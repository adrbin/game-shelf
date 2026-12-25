"""Generate the Game Shelf app icons using only the Python standard library."""
import math
import struct
import zlib
from pathlib import Path

ROOT = Path(__file__).parent
BACKGROUND = (16, 20, 30)
MINT = (141, 231, 197)
INK = (16, 37, 31)
LINES = [(5, 10, 16, 4), (16, 4, 27, 10), (27, 10, 16, 16), (16, 16, 5, 10),
         (5, 16, 16, 22), (16, 22, 27, 16), (5, 22, 16, 28), (16, 28, 27, 22)]


def distance(x, y, line):
    a, b, c, d = line
    t = max(0, min(1, ((x-a)*(c-a) + (y-b)*(d-b)) / ((c-a)**2 + (d-b)**2)))
    return math.hypot(x-a-t*(c-a), y-b-t*(d-b))


def color(x, y):
    # A rounded mint tile with the same stacked shelf mark as the header.
    dx, dy = max(abs(x-.5)-.27, 0), max(abs(y-.5)-.27, 0)
    if math.hypot(dx, dy) > .10:
        return BACKGROUND
    u, v = (x-.25)*64, (y-.25)*64
    if any(distance(u, v, line) < 1.3 for line in LINES):
        return INK
    return MINT


def chunk(kind, data):
    return struct.pack('!I', len(data)) + kind + data + struct.pack('!I', zlib.crc32(kind + data) & 0xffffffff)


def generate(size, filename):
    rows = bytearray()
    for y in range(size):
        rows.append(0)
        for x in range(size):
            samples = [color((x+sx)/size, (y+sy)/size) for sx in (.25, .75) for sy in (.25, .75)]
            rows.extend(round(sum(p[i] for p in samples)/4) for i in range(3))
    png = b'\x89PNG\r\n\x1a\n'
    png += chunk(b'IHDR', struct.pack('!2I5B', size, size, 8, 2, 0, 0, 0))
    png += chunk(b'IDAT', zlib.compress(bytes(rows), 9)) + chunk(b'IEND', b'')
    (ROOT / filename).write_bytes(png)


for dimension, name in [(180, 'apple-touch-icon.png'), (192, 'icon-192.png'), (512, 'icon-512.png')]:
    generate(dimension, name)
