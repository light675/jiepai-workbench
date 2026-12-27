#!/usr/bin/env bash
# Run from the private staging directory on Ubuntu ARM64. No edits to sshd, other apps, ports or OS runtimes.
set -euo pipefail
umask 077
test "$(id -u)" -ne 0
test "$(uname -m)" = aarch64
test "$(stat -c %a .)" = 700
test -f ./core.tar.gz && test -f ./node-v24.24.0-linux-arm64.tar.xz
test "$#" -eq 1
[[ "$1" =~ ^[a-f0-9]{64}$ ]]
echo "$1  core.tar.gz" | sha256sum -c -
echo '1d72b6c0f94bed300f455af7a57c373b1b899cf6768c51176b336a200db5de31  node-v24.24.0-linux-arm64.tar.xz' | sha256sum -c -
n=node-v24.24.0-linux-arm64
test -z "$(find check-core -type l -print -quit)"
test -z "$(find check-core ! -type d ! -type f -print -quit)"
test -z "$(ss -Hlt 'sport = :17646')"
test "$(tar -xOf "$n.tar.xz" "$n/bin/node" | sha256sum | cut -d' ' -f1)" = "$(sha256sum "$n/bin/node" | cut -d' ' -f1)"
test -x "$n/bin/node"
python3 - <<'PY'
import tarfile, pathlib, hashlib
p=pathlib.Path('check-core')
files=set()
with tarfile.open('core.tar.gz') as archive:
    for obj in archive:
        if obj.isdir(): continue
        name=pathlib.PurePosixPath(obj.name)
        assert obj.isfile() and not name.is_absolute() and '..' not in name.parts
        assert name not in files
        assert hashlib.sha256(archive.extractfile(obj).read()).digest()==hashlib.sha256((p/name).read_bytes()).digest()
        files.add(name)
assert {f.relative_to(p) for f in p.rglob('*') if f.is_file()}==files
print("Verified application files:",len(files))
PY
base=/opt/jiepai
hub=/var/lib/jiepai-hub
work=/var/lib/jiepai-worker
for p in "$base" "$hub" "$work" /etc/jiepai /etc/systemd/system/jiepai-hub.service /etc/systemd/system/jiepai-worker.service; do
  if sudo -n test -e "$p" || sudo -n test -L "$p"; then echo 'Existing install detected. No replacement.' >&2; exit 1; fi
done
for account in jiepai-hub jiepai-worker; do
  if getent passwd "$account" >/dev/null || getent group "$account" >/dev/null; then exit 1; fi
done
for account in jiepai-hub jiepai-worker; do
  sudo -n useradd --system --no-create-home --user-group -d "/var/lib/$account" --shell /usr/sbin/nologin "$account"
  sudo -n install -d -m 0700 -o "$account" -g "$account" "/var/lib/$account"
done
sudo -n install -d -m 0755 "$base" "$base/bin" "$base/v10" "$base/ops" /etc/jiepai
sudo -n install -m 0755 "$n/bin/node" "$base/bin/node"
sudo -n install -m 0644 "$n/LICENSE" "$base/bin/node-LICENSE"
sudo -n cp -R --no-preserve=ownership,mode,timestamps ./check-core/. "$base/v10/"
sudo -n find "$base/v10" -type d -exec chmod 755 '{}' +
sudo -n find "$base/v10" -type f -exec chmod 644 '{}' +
as_hub(){ sudo -n -H -u jiepai-hub -- "$@"; }
as_worker(){ sudo -n -H -u jiepai-worker -- "$@"; }
cd "$base/v10"
as_hub openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -noenc -sha256 -days 365 \
  -keyout "$hub/tls.key" -out "$hub/tls.pem" -subj '/CN=Jiepai Private Hub' \
  -addext 'subjectAltName=IP:127.0.0.1' -addext 'extendedKeyUsage=serverAuth' \
  -addext 'basicConstraints=critical,CA:FALSE' -addext 'keyUsage=critical,digitalSignature'
as_hub chmod 0600 "$hub/tls.key"
as_hub "$base/bin/node" agent/hub.cjs init "$hub/controller" https://127.0.0.1:17646 "$hub/tls.pem" "$hub/tls.key"
sudo -n install -o root -g root -m 644 "$hub/tls.pem" /etc/jiepai/hub-public.pem
as_hub "$base/bin/node" -e "const fs=require('fs'),f='$hub/controller/controller.json',d=JSON.parse(fs.readFileSync(f)); d.dispatch=true;fs.writeFileSync(f,JSON.stringify(d,null,2),{flush:true})"
as_hub "$base/bin/node" agent/node-setup.cjs check controller "$hub/controller/controller.json"
as_worker "$base/bin/node" agent/node-worker.cjs init "$work/device" https://127.0.0.1:17646 /etc/jiepai/hub-public.pem '甲骨文 · 主工作端'
as_worker install -d -m 700 "$work/work" "$work/work/example"
as_worker sh -c 'umask 077;printf "function sum(a,b) { return a + b; }\n" > "$HOME/work/example/sum.js"'
as_hub "$base/bin/node" --version
as_worker "$base/bin/node" --version
openssl x509 -in /etc/jiepai/hub-public.pem -noout -enddate
echo 'Private deployment initialized. No listener started.'
