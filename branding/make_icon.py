# Stave's icon: a page of sheet music with a gold ribbon, on deep navy.
import cairosvg, math

BG = "#12141b"

def art(scale=1.0, mono=False):
    s = scale
    def T(x, y):
        return 512 + (x - 512) * s, 512 + (y - 512) * s
    ink = "#ffffff" if mono else "#2b2620"
    paper = "#ffffff" if mono else "#f6f2e9"
    parts = []
    # page, tilted a little
    px, py, pw, ph = 292, 176, 440, 640
    x0, y0 = T(px, py)
    parts.append(f'<g transform="rotate(-6 512 512)">')
    if mono:
        parts.append(f'<rect x="{x0}" y="{y0}" width="{pw*s}" height="{ph*s}" rx="{36*s}" fill="none" stroke="#fff" stroke-width="{26*s}"/>')
    else:
        parts.append(f'<rect x="{x0+10*s}" y="{y0+18*s}" width="{pw*s}" height="{ph*s}" rx="{36*s}" fill="#000" opacity="0.35"/>')
        parts.append(f'<rect x="{x0}" y="{y0}" width="{pw*s}" height="{ph*s}" rx="{36*s}" fill="{paper}"/>')
    # three staves
    for k, sy in enumerate([300, 480, 660]):
        for i in range(5):
            a = T(px + 52, sy + i * 22)
            b = T(px + pw - 52, sy + i * 22)
            parts.append(f'<line x1="{a[0]}" y1="{a[1]}" x2="{b[0]}" y2="{b[1]}" stroke="{ink}" stroke-width="{7*s}" stroke-linecap="round"/>')
        # notes: ellipse heads with stems
        notes = [(px + 120, sy + 66), (px + 205, sy + 44), (px + 290, sy + 22), (px + 370, sy + 55)]
        if k == 1:
            notes = [(px + 120, sy + 22), (px + 205, sy + 55), (px + 290, sy + 77), (px + 370, sy + 33)]
        if k == 2:
            notes = [(px + 120, sy + 44), (px + 205, sy + 22), (px + 290, sy + 44), (px + 370, sy + 66)]
        for nx, ny in notes:
            cx, cy = T(nx, ny)
            parts.append(f'<ellipse cx="{cx}" cy="{cy}" rx="{19*s}" ry="{14*s}" transform="rotate(-25 {cx} {cy})" fill="{ink}"/>')
            sx, sy1 = T(nx + 17, ny)
            _, sy2 = T(nx + 17, ny - 78)
            parts.append(f'<line x1="{sx}" y1="{sy1}" x2="{sx}" y2="{sy2}" stroke="{ink}" stroke-width="{7*s}" stroke-linecap="round"/>')
    parts.append('</g>')
    # gold ribbon
    if not mono:
        rx, ry = T(338, 150)
        parts.append(f'<path d="M {rx} {ry} h {70*s} v {210*s} l {-35*s} {-30*s} l {-35*s} {30*s} z" fill="#e3b459"/>')
    return "".join(parts)

def svg(body, bg=None):
    b = f'<rect width="1024" height="1024" fill="{bg}"/>' if bg else ""
    return f'<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">{b}{body}</svg>'

files = {
    "icon.svg": svg(art(1.0), BG),
    "icon-fg.svg": svg(art(0.7)),
    "icon-bg.svg": svg("", BG),
    "icon-mono.svg": svg(art(0.7, mono=True)),
}
for name, content in files.items():
    open(name, "w").write(content)
    cairosvg.svg2png(bytestring=content.encode(), write_to=name.replace(".svg", ".png"), output_width=1024, output_height=1024)
cairosvg.svg2png(bytestring=files["icon.svg"].encode(), write_to="play-icon-512.png", output_width=512, output_height=512)
print("ok")
