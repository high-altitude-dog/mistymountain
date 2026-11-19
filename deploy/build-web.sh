#!/bin/sh
# Copies the three apps from their working sources into web/ (run in the workspace before packaging).
set -e
D=$(dirname "$0")
cp /home/claude/misty/index.html "$D/web/staff/index.html"
python3 - "$D/web/refresher/index.html" <<'PY'
import sys
s=open('/home/claude/refresher/index.html').read()
s=s.replace('<title>Safety Refresher prototype</title>','<title>Safety Refresher</title>\n<meta name="misty-api" content="/api">\n<link rel="icon" href="/staff/icon-192.png">',1)
open(sys.argv[1],'w').write(s)
PY
echo "web/ updated"
