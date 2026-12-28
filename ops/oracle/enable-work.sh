#!/bin/bash
# Run as root from the verified release wrapper directory while the team is idle.
# This only configures managed workspaces. Existing directory bind mounts are opt-in.
set -euo pipefail
umask 0027
test "$(id -u)" = 0
release=${1:-/opt/jiepai/v10}
[[ "$release" =~ ^/opt/jiepai/(v10|release-[a-z0-9.-]+)$ ]]
test "$(realpath "$release")" = "$release"
test -x /usr/bin/bwrap
test -x /usr/bin/git
test -f "$release/agent/direct-checkout.cjs"
test -f "$release/agent/direct-sandbox.cjs"
test -f "$release/agent/direct-work.cjs"
base=/var/lib/jiepai-work
test ! -L "$base" && test ! -L "$base/jiepai-managed" || exit 1
getent group jiepai-work >/dev/null || groupadd --system jiepai-work
install -d -o root -g jiepai-work -m 0750 "$base"
install -d -o root -g jiepai-work -m 2770 "$base/jiepai-managed"
# Keep the service umask for account files. Only new shared workspaces inherit
# group access, including when a different CLI creates a new subdirectory.
python3 - "$base/jiepai-managed" <<'PY'
import ctypes as c,sys,os
lib=c.CDLL('libacl.so.1',use_errno=True)
lib.acl_from_text.restype=c.c_void_p
acl=c.c_void_p(lib.acl_from_text(b'u::rwx,g::rwx,o::---'))
if not acl or lib.acl_set_file(os.fsencode(sys.argv[1]),0x4000,acl)!=0:
    raise OSError(c.get_errno(),'default workspace ACL')
lib.acl_free(acl)
PY
units=/etc/systemd/system
test -f "$release/agent/direct-search.cjs"
install -m 0644 jiepai-checkout.socket jiepai-checkout.service jiepai-search.socket jiepai-search.service "$units/"
for svc in hub roles worker checkout search; do
  if [[ $svc = roles ]] && ! systemctl cat jiepai-roles.service >/dev/null 2>&1; then continue; fi
  root="$units/jiepai-$svc.service.d"
  install -d -m0755 "$root"
  {
    echo '[Service]'
    echo "WorkingDirectory=$release"
    if [[ $svc != checkout && $svc != search ]];then
      echo SupplementaryGroups=jiepai-work
      echo 'Environment=JIEPAI_CREW_WORK=1'
      echo "BindPaths=$base/jiepai-managed:/run/jiepai-work/jiepai-managed"
    fi
    if [[ $svc = hub ]];then
      echo 'Environment=JIEPAI_CREW_CHECKOUT=/run/jiepai-checkout.sock'
      echo 'Environment=JIEPAI_CREW_SEARCH=/run/jiepai-search.sock'
    elif [[ $svc = roles || $svc = worker ]];then
      echo "CacheDirectory=jiepai-build-$svc"
      echo 'CacheDirectoryMode=0700'
      echo 'IPAddressDeny=link-local'
      echo 'Environment=JIEPAI_CREW_NETWORK=1'
    fi
  } >"$root/80-direct-work.conf"
  chmod 0644 "$root/80-direct-work.conf"
done
systemctl daemon-reload
systemctl enable --now jiepai-checkout.socket jiepai-search.socket
echo 'Configuration installed. Restart the idle checkout, controller and execution services to activate.'
