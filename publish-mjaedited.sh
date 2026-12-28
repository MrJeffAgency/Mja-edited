#!/bin/sh
# Publish a plugin to the Mja-edited store (Cloudflare Worker admin API).
#   Usage:  sh publish-mjaedited.sh /path/to/plugin.zip [download-url]
#
# - Reads plugin.json (and readme/changelog content) from the zip and registers/updates it.
# - If download-url is omitted, uses plugin.json "download"; otherwise auto-derives:
#     https://raw.githubusercontent.com/MrJeffAgency/Mja-edited/main/api/Plug/plugins/<zip-name>
#   (override base with $MJA_RAW_BASE). The zip must already be hosted at that URL.
# - Your admin token is read from $MJA_ADMIN_TOKEN, or from ~/.mjaedited_key, or asked for (hidden).
# Never paste the token into chats or commit it to GitHub.

ZIP="$1"
DOWNLOAD_URL="$2"
URL="${MJA_API_URL:-https://mja-edited-api.hdo-box.workers.dev/api/admin/plugins}"
KEYFILE="$HOME/.mjaedited_key"

[ -n "$ZIP" ] && [ -f "$ZIP" ] || {
	echo "Usage: sh publish-mjaedited.sh /path/to/plugin.zip [download-url]"
	echo "Zip not found: $ZIP"
	exit 1
}
command -v curl >/dev/null 2>&1 || { echo "Install curl first: apk add curl   (Termux: pkg install curl)"; exit 1; }
command -v python3 >/dev/null 2>&1 || { echo "python3 is required to read plugin.json from the zip."; exit 1; }

if [ -n "$MJA_ADMIN_TOKEN" ]; then
	KEY="$MJA_ADMIN_TOKEN"
elif [ -f "$KEYFILE" ]; then
	KEY=$(cat "$KEYFILE")
else
	printf "Paste your Mja-edited ADMIN_TOKEN (hidden): "
	stty -echo 2>/dev/null; read -r KEY; stty echo 2>/dev/null; echo
	printf "Save it in %s for next time? (y/n) " "$KEYFILE"; read -r A
	if [ "$A" = "y" ]; then (umask 077; printf '%s' "$KEY" > "$KEYFILE"); echo "Saved. Only you can read it."; fi
fi
[ -n "$KEY" ] || { echo "Missing admin token."; exit 1; }

PAYLOAD=$(python3 - "$ZIP" "$DOWNLOAD_URL" "$MJA_RAW_BASE" <<'PY'
import json, os, sys, zipfile
zip_path = sys.argv[1]
download = sys.argv[2] if len(sys.argv) > 2 else ""
raw_base = sys.argv[3] if len(sys.argv) > 3 and sys.argv[3] else "https://raw.githubusercontent.com/MrJeffAgency/Mja-edited/main/api/Plug/plugins"
with zipfile.ZipFile(zip_path) as z:
    names = z.namelist()
    name = "plugin.json" if "plugin.json" in names else next((n for n in names if n.endswith("/plugin.json") or n.endswith("plugin.json")), None)
    if not name:
        print("ERROR: plugin.json not found in zip", file=sys.stderr)
        sys.exit(2)
    plugin = json.loads(z.read(name).decode("utf-8"))
    def read_text(key):
        val = plugin.get(key)
        if not val or str(val).startswith("http"):
            return ""
        val = str(val).lstrip("/")
        target = val if val in names else next((n for n in names if n == val or n.endswith("/" + val)), None)
        if not target:
            return ""
        try:
            return z.read(target).decode("utf-8", errors="replace")
        except Exception:
            return ""
    readme = read_text("readme")
    changelog = read_text("changelogs") or read_text("changelog")
    if readme:
        plugin["description"] = readme
    if changelog:
        plugin["changelogs"] = changelog
if download:
    plugin["download"] = download
if not plugin.get("download"):
    base_name = os.path.basename(zip_path)
    plugin["download"] = raw_base.rstrip("/") + "/" + base_name
    print("INFO: using download URL " + plugin["download"], file=sys.stderr)
print(json.dumps(plugin, ensure_ascii=False))
PY
) || exit $?

HDR=$(mktemp)
BODY=$(mktemp)
(umask 077; printf 'Authorization: Bearer %s\n' "$KEY" > "$HDR")
(umask 077; printf '%s' "$PAYLOAD" > "$BODY")

echo "Publishing $(python3 -c "import json,sys; p=json.loads(sys.argv[1]); print(p.get('id','?') + ' v' + p.get('version','?'))" "$PAYLOAD") ..."
curl --fail-with-body -sS -X POST "$URL" \
	-H @"$HDR" \
	-H "Content-Type: application/json" \
	--data-binary @"$BODY"
STATUS=$?
rm -f "$HDR" "$BODY"
echo
[ $STATUS -eq 0 ] && echo "Done." || echo "Publish failed (see the message above)."
exit $STATUS
