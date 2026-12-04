"""Static string/class extraction from the SpotHero APK (read-only, never executes it).

No decompiler is installed (REA_JADX_MCP_JAR / apktool absent), so this parses the DEX
string/type tables and the resources.arsc string pools directly from the ZIP.
"""

import collections
import json
import re
import struct
import zipfile

APK = (
    r"C:\Users\Manikandan\Downloads\Mobile Devices"
    r"\com.spothero.spothero_9.1.0-37431_minAPI31(arm64-v8a,armeabi-v7a,x86,x86_64)(nodpi)_apkmirror.com.apk"
)
OUT = r"C:\Users\Manikandan\drive-park\.rea-spothero\spothero"


def uleb128(data, p):
    result = 0
    shift = 0
    while True:
        b = data[p]
        p += 1
        result |= (b & 0x7F) << shift
        if not b & 0x80:
            return result, p
        shift += 7


def dex_strings(data):
    size, off = struct.unpack_from("<II", data, 0x38)
    out = []
    for i in range(size):
        p = struct.unpack_from("<I", data, off + i * 4)[0]
        _, p = uleb128(data, p)
        end = data.find(b"\x00", p)
        if end < 0:
            break
        out.append(data[p:end].decode("utf-8", "replace"))
    return out


def dex_types(data, strings):
    size, off = struct.unpack_from("<II", data, 0x40)
    out = []
    for i in range(size):
        idx = struct.unpack_from("<I", data, off + i * 4)[0]
        if idx < len(strings):
            out.append(strings[idx])
    return out


def read_pool(data, base):
    ctype, hsize, csize, count, _styles, flags, sstart = struct.unpack_from("<HHIIIII", data, base)
    if ctype != 0x0001:
        return []
    utf8 = bool(flags & 0x100)
    offsets = struct.unpack_from("<%dI" % count, data, base + hsize)
    strings = []
    data_start = base + sstart
    for rel in offsets:
        p = data_start + rel
        try:
            if utf8:
                n = data[p]
                p += 1
                if n & 0x80:
                    n = ((n & 0x7F) << 8) | data[p]
                    p += 1
                n2 = data[p]
                p += 1
                if n2 & 0x80:
                    p += 1
                strings.append(data[p : p + n].decode("utf-8", "replace"))
            else:
                n = struct.unpack_from("<H", data, p)[0]
                p += 2
                if n & 0x8000:
                    n = ((n & 0x7FFF) << 16) | struct.unpack_from("<H", data, p)[0]
                    p += 2
                strings.append(data[p : p + n * 2].decode("utf-16-le", "replace"))
        except (IndexError, struct.error, UnicodeDecodeError):
            continue
    return strings


def arsc_strings(data):
    if len(data) < 12:
        return []
    header_size = struct.unpack_from("<H", data, 2)[0]
    out = []
    p = header_size
    total = len(data)
    while p + 8 <= total:
        ctype, hsize, csize = struct.unpack_from("<HHI", data, p)
        if csize < 8:
            break
        if ctype == 0x0001:
            out.extend(read_pool(data, p))
        elif ctype == 0x0200:
            inner, end = p + hsize, p + csize
            while inner + 8 <= end:
                itype, _ih, isize = struct.unpack_from("<HHI", data, inner)
                if isize < 8:
                    break
                if itype == 0x0001:
                    out.extend(read_pool(data, inner))
                inner += isize
        p += csize
    return out


KEYWORDS = [
    "monthly", "guarantee", "walk", "clearance", "height", "charging", "filter",
    "sort", "checkout", "cancel", "refund", "extend", "ticket", "garage", "airport",
    "event", "coupon", "promo", "reward", "loyalty", "business", "valet", "oversize",
    "accessib", "plate", "reserve", "discount", "unlimited", "pass", "subscription",
    "scan", "gate", "entry", "exit", "notify", "review", "rating", "camera", "valet",
    "shuttle", "night", "weekend", "hourly", "daily", "electric", "ev",
]

z = zipfile.ZipFile(APK)
names = z.namelist()
dex_files = [n for n in names if re.fullmatch(r"classes\d*\.dex", n)]
arsc = z.read("resources.arsc") if "resources.arsc" in names else b""

all_strings, class_descriptors, per_dex = [], [], {}
for name in dex_files:
    data = z.read(name)
    strings = dex_strings(data)
    per_dex[name] = len(strings)
    all_strings.extend(strings)
    class_descriptors.extend(t for t in dex_types(data, strings) if t.startswith("L") and t.endswith(";"))

arsc_text = arsc_strings(arsc)

print("dex files:", dex_files)
print("dex string counts:", per_dex, "total:", len(all_strings))
print("arsc strings:", len(arsc_text))

packages = collections.Counter()
for d in class_descriptors:
    body = d[1:-1]
    if body.startswith("com/spothero"):
        packages["/".join(body.split("/")[:4])] += 1
print("spothero class buckets:", len(packages))

own = {s for s in all_strings if re.search(r"[A-Za-z]{3}", s) and len(s) >= 4}
res = {s for s in arsc_text if re.search(r"[A-Za-z]{2}", s) and len(s) >= 3 and not s.startswith("@")}
uniq = sorted({s.strip().replace("\n", " ") for s in own | res if 3 <= len(s.strip()) <= 160})
print("unique text lines:", len(uniq))

buckets = collections.defaultdict(list)
for s in uniq:
    low = s.lower()
    for kw in KEYWORDS:
        if kw in low:
            buckets[kw].append(s)

with open(OUT + "-strings.txt", "w", encoding="utf-8") as f:
    f.write("\n".join(uniq))
with open(OUT + "-classes.txt", "w", encoding="utf-8") as f:
    f.write("\n".join(sorted(set(class_descriptors))))
with open(OUT + "-keywords.json", "w", encoding="utf-8") as f:
    json.dump({k: v[:120] for k, v in sorted(buckets.items())}, f, indent=1)
with open(OUT + "-packages.txt", "w", encoding="utf-8") as f:
    for pkg, n in packages.most_common():
        f.write("%6d %s\n" % (n, pkg))

print("keyword buckets:", {k: len(v) for k, v in sorted(buckets.items())})
print("wrote", OUT + "-strings.txt")
