"""Linux terminal host. File descriptors 0/1 are the caller's private pipes."""
import errno
import fcntl
import os
import select
import signal
import struct
import sys
import termios


def take(n):
    data = bytearray()
    while len(data) < n:
        part = os.read(0, n - len(data))
        if not part:
            raise EOFError
        data.extend(part)
    return bytes(data)


def number():
    return struct.unpack("<I", take(4))[0]


def resize(fd):
    cols, rows = struct.unpack("<HH", take(4))
    fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack("HHHH", rows, cols, 0, 0))


def drain(fd):
    try:
        data = os.read(fd, 65536)
    except OSError as err:
        if err.errno == errno.EIO:  # last slave closed
            return False
        if err.errno == errno.EAGAIN:
            return True
        raise
    if not data:
        return False
    view = memoryview(data)
    while view:
        view = view[os.write(1, view):]
    return True


def relay(pid, master):
    os.set_blocking(master, False)
    pending = b""
    while True:
        # Throttle large pastes via the pipe while continuing to drain output.
        read, write, _ = select.select([master] if pending else [0, master],
                                       [master] if pending else [], [], 0.25)
        if master in read and not drain(master):
            return
        if master in write:
            try:
                pending = pending[os.write(master, pending):]
            except BlockingIOError:
                pass
        if 0 in read:
            op = take(1)
            if op == b"\x01":
                pending = take(number())
            elif op == b"\x02":
                resize(master)
            elif op == b"\x03":
                raise EOFError
            else:
                raise ValueError
        if os.waitid(os.P_PID, pid, os.WEXITED | os.WNOHANG | os.WNOWAIT):
            # Capture the last screen even if a grandchild kept the tty open.
            while select.select([master], [], [], 0)[0] and drain(master):
                pass
            return


def main():
    master, slave = os.openpty()
    resize(slave)
    argv = [take(number()) for _ in range(number())]
    pid = os.fork()
    if not pid:
        try:
            os.close(master)
            os.setsid()
            fcntl.ioctl(slave, termios.TIOCSCTTY, 0)
            for fd in (0, 1, 2):
                os.dup2(slave, fd)
            os.close(slave)
            signal.signal(signal.SIGPIPE, signal.SIG_DFL)
            os.execv(argv[0], argv)
        except BaseException:
            os._exit(127)
    os.close(slave)
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(130))
    try:
        relay(pid, master)
    except EOFError:
        pass
    finally:
        signal.signal(signal.SIGTERM, signal.SIG_IGN)
        os.close(master)
        try:
            os.killpg(pid, signal.SIGKILL)
        except ProcessLookupError:
            # Caller could close the input pipe before setsid() in the child.
            try:
                os.kill(pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
        _, status = os.waitpid(pid, 0)
    return os.WEXITSTATUS(status) if os.WIFEXITED(status) else 128 + os.WTERMSIG(status)


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception:
        # Never echo arguments or private input in diagnostics.
        sys.exit(125)
