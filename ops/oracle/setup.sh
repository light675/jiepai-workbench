#!/usr/bin/env bash
# Fresh host only. Run as a regular deployment user, in the unpacked release directory.
set -euo pipefail
umask 077
test "$(id -u)" -ne 0
test "$(uname -m)" = aarch64
cd "$(dirname "$0")"
test "$(stat -c %a .)" = 700
sha256sum --quiet -c SHA256SUMS
n=node-v24.24.0-linux-arm64
echo "1d72b6c0f94bed300f455af7a57c373b1b899cf6768c51176b336a200db5de31  $n.tar.xz" | sha256sum -c -
test ! -e check-core
test ! -e "$n"
test ! -L check-core
test ! -L "$n"
test "$#" -eq 0 || test "$#" -eq 3
if [ "$#" -eq 3 ];then
  [[ "$1" = /* && -f "$1" && ! -L "$1" && -x "$1" && "$2" =~ ^[0-9a-f]{64}$ && "$3" =~ ^opencode/[a-z0-9.-]+-free$ ]]
  test "$(sha256sum < "$1" | cut -d' ' -f1)" = "$2"
fi
sudo -n true
mkdir -m700 check-core
tar -xzf core.tar.gz --no-same-owner -C check-core
tar -xJf "$n.tar.xz" --no-same-owner "$n/bin/node" "$n/LICENSE"
bash bootstrap.sh "$(sha256sum core.tar.gz | cut -d' ' -f1)"
base=/opt/jiepai
sudo -n install -m0644 client.cjs contract.cjs enroll.cjs worker-profile.cjs "$base/ops/"
sudo -n install -m0644 jiepai-hub.service jiepai-worker.service /etc/systemd/system/
sudo -n systemctl daemon-reload
if [ "$#" -eq 3 ];then
  sudo -n install -m0755 "$1" "$base/bin/opencode"
  test "$(sha256sum < "$base/bin/opencode" | cut -d' ' -f1)" = "$2"
fi
cd "$base/v10"
hub(){ sudo -n -H -u jiepai-hub -- "$base/bin/node" "$base/ops/enroll.cjs" "$@"; }
worker(){ sudo -n -H -u jiepai-worker -- "$base/bin/node" "$@"; }
worker "$base/ops/worker-profile.cjs" "${3:-}"
sudo -n systemctl enable --now jiepai-hub
for i in {1..30};do
  if curl --cacert /etc/jiepai/hub-public.pem -fs -o /dev/null https://127.0.0.1:17646/;then break;fi
  sleep 0.4
done
pair="$(hub invite --private-pipe | worker "$base/ops/enroll.cjs" present)"
mapfile -t proof < <(printf '%s' "$pair" | python3 -c 'import json,sys; p=json.load(sys.stdin); print(p["id"]); print(p["fingerprint"])')
test "${#proof[@]}" = 2
hub approve "${proof[0]}" "${proof[1]}"
sudo -n systemctl enable --now jiepai-worker
sudo -n systemctl is-active jiepai-hub jiepai-worker
hub status
