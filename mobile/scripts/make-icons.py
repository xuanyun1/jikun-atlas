"""Generate the mobile PWA icons (development-time helper; needs Pillow)."""
from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "assets" / "icons"
BG = (45, 107, 87, 255)
MARK = (255, 255, 255, 255)


def make_icon(size: int, maskable: bool = False) -> Image.Image:
    image = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(image)
    if maskable:
        draw.rectangle([0, 0, size - 1, size - 1], fill=BG)
    else:
        draw.rounded_rectangle([0, 0, size - 1, size - 1], radius=int(size * 0.22), fill=BG)
    center = size / 2
    width = size * (0.44 if maskable else 0.5)
    height = size * (0.36 if maskable else 0.4)
    stroke = max(2, round(size * 0.042))
    left, top = center - width / 2, center - height / 2
    right, bottom = center + width / 2, center + height / 2
    third = width / 3
    outline = [
        (left, top + height * 0.28),
        (left + third, top),
        (left + third * 2, top + height * 0.22),
        (right, top),
        (right, bottom - height * 0.28),
        (left + third * 2, bottom),
        (left + third, bottom - height * 0.22),
        (left, bottom),
        (left, top + height * 0.28),
    ]
    draw.line(outline, fill=MARK, width=stroke, joint="curve")
    draw.line([(left + third, top), (left + third, bottom - height * 0.22)], fill=MARK, width=stroke)
    draw.line([(left + third * 2, top + height * 0.22), (left + third * 2, bottom)], fill=MARK, width=stroke)
    return image


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    make_icon(192).save(OUT / "icon-192.png")
    make_icon(512).save(OUT / "icon-512.png")
    make_icon(512, maskable=True).save(OUT / "maskable-512.png")
    make_icon(180, maskable=True).save(OUT / "apple-touch-icon.png")
    print("icons written to", OUT)


if __name__ == "__main__":
    main()
