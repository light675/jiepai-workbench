#!/usr/bin/env bash
# Install one SSH relay on IPv4 loopback only. Does not change the system SSH daemon, login keys or firewall.
set -euo pipefail
umask 077
test "$(id -u)" -ne 0
test "$#" -eq 1
test -x /usr/sbin/sshd
test -d /etc/jiepai
test -z "$(ss -Hlt '( sport = :17647 or sport = :17648 )')"
src="$(cd "$(dirname "$0")" && pwd)"
target=/etc/jiepai/relay
units=/etc/systemd/system
if getent passwd jiepai-relay >/dev/null || getent group jiepai-relay >/dev/null;then exit 1;fi
for f in "$target" "$units/jiepai-relay.socket" "$units/jiepai-relay@.service";do
  if sudo -n test -e "$f" || sudo -n test -L "$f";then exit 1;fi
done
# Reject key options or extra lines coming from a client. Install fixed restrictions ourselves.
test "$(wc -l < "$1")" -eq 1
ssh-keygen -lf "$1" >/dev/null
read -r kind pub label < <(sed 's/\r$//' "$1")
test "$kind" = ssh-ed25519
[[ "$pub" =~ ^[A-Za-z0-9+/]{68}$ ]]
test "$label" = jiepai-test-only
sudo -n useradd --system --no-create-home --user-group -d /nonexistent --shell /usr/sbin/nologin jiepai-relay
sudo -n install -d -m 0755 "$target"
sudo -n ssh-keygen -q -t ed25519 -N '' -C jiepai-local-relay -f "$target/host"
printf 'from="127.0.0.1",restrict,port-forwarding,permitlisten="127.0.0.1:17648" ssh-ed25519 %s jiepai-test-only\n' "$pub" |
  sudo -n install -o root -g root -m 0644 /dev/stdin "$target/authorized_keys"
sudo -n install -m 0644 "$src/sshd-test.conf" "$target/sshd-test.conf"
sudo -n /usr/sbin/sshd -t -f "$target/sshd-test.conf"
effective="$(sudo -n /usr/sbin/sshd -T -f "$target/sshd-test.conf")"
for rule in 'allowtcpforwarding remote' 'permitlisten 127.0.0.1:17648' 'permitopen none' 'maxsessions 0' \
  'passwordauthentication no' 'allowstreamlocalforwarding no' 'gatewayports no' 'allowusers jiepai-relay';do
  grep -Fx "$rule" <<<"$effective"
done
sudo -n install -m 0644 "$src/jiepai-relay.socket" "$src/jiepai-relay@.service" "$units/"
sudo -n systemctl daemon-reload
sudo -n systemctl enable --now jiepai-relay.socket
sudo -n systemctl is-active jiepai-relay.socket
ss -Hlt 'sport = :17647'
test -z "$(ss -Hlt 'sport = :17648')"
