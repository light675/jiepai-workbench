"""Read only synthetic HAR entries using the two pinned offline wheels."""
import hashlib
import json
import os
import sys
from pathlib import Path

ALLOW = {
    'reverse_api_engineer-0.19.0-py3-none-any.whl': '89d938567e8135449111870aae63f4f4ff2321a270121937f1173989b9509765',
    'idna-3.22-py3-none-any.whl': '31a31af1332d71003834bba75d6ace36b5c68932a27e803d745d3fb0e78988e4',
}
ORIGIN = 'https://sample.invalid'


def limit(event, args):
    if event.startswith(('socket.', 'subprocess.', 'os.exec', 'os.spawn')) or event in (
        'os.system', 'os.remove', 'os.rmdir', 'os.rename', 'os.mkdir', 'os.startfile'
    ):
        raise PermissionError('operation not needed')
    if event == 'open' and (args[2] & (os.O_WRONLY | os.O_RDWR | os.O_CREAT | os.O_APPEND | os.O_TRUNC)):
        raise PermissionError('read only')


def pinned(folder):
    wheels = []
    for name, sha in ALLOW.items():
        wheel = folder / name
        if wheel.is_symlink() or not wheel.is_file() or wheel.stat().st_size > 2**20:
            raise ValueError('wheel')
        if hashlib.sha256(wheel.read_bytes()).hexdigest() != sha:
            raise ValueError('wrong digest')
        wheels.append(str(wheel))
    sys.path[:0] = wheels
    from reverse_api import traffic, __version__
    if __version__ != '0.19.0':
        raise ValueError('version')
    return traffic


def example(pairs):
    # Neither original strings nor original field names are present in the input.
    types = (None, True, 1, 1.25, 'sample', [], {})
    return json.dumps({'value_' + chr(97 + i): types[k] for i, k in pairs})


def sample(row):
    index, method, status, inp, out = row
    request = {'url': ORIGIN + '/channel-' + chr(97 + index), 'method': method, 'headers': []}
    response = {'status': status, 'content': {}}
    if inp:
        request['postData'] = {'mimeType': 'application/json', 'text': example(inp)}
    if out:
        response['content'] = {'mimeType': 'application/json', 'text': example(out)}
    return {'request': request, 'response': response}


def main():
    if sys.version_info < (3, 11) or not (sys.flags.isolated and sys.flags.no_site and sys.flags.dont_write_bytecode):
        raise ValueError('python')
    sys.addaudithook(limit)
    traffic = pinned(Path(sys.argv[1]))
    rows = json.loads(sys.stdin.buffer.read(230000))
    if not rows:
        raise ValueError('empty')
    data = traffic.observe([sample(row) for row in rows], origins=[ORIGIN])
    sys.stdout.write(json.dumps({'version': '0.19.0', 'python': sys.version.split()[0], **data}))


if __name__ == '__main__':
    try:
        main()
    except Exception:
        sys.exit(2)
