"""Génère les icônes natives (Expo) à partir du dessin officiel de public/icon-512.png.

Le logo est redessiné en vectoriel (cercles + crossfader) puis sur-échantillonné,
pour avoir des bords nets en 1024 px au lieu d'agrandir le PNG 512 px.

    python3 scripts/generate-icons.py
"""
from PIL import Image, ImageDraw

BG = (11, 13, 18, 255)        # #0b0d12
CYAN = (34, 211, 238, 255)    # #22d3ee
PINK = (244, 114, 182, 255)   # #f472b6
TRACK = (30, 36, 48, 255)
KNOB = (232, 236, 243, 255)
SS = 4  # sur-échantillonnage


def draw_logo(size, content_scale=1.0, background=True, mono=False):
    """Dessine le logo sur un carré de `size` px.

    Coordonnées d'origine : grille 512 px de public/icon-512.png.
    `content_scale` réduit le dessin autour du centre (zone sûre des icônes adaptatives).
    """
    big = size * SS
    im = Image.new('RGBA', (big, big), BG if background else (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    k = big / 512 * content_scale
    off = big / 2 - 256 * k
    # Le dessin d'origine est un peu haut (cercles à y=235, slider à y=399) : on le centre.
    dy = (256 - (123 + 428) / 2) * k

    def P(x, y):
        return (off + x * k, off + y * k + dy)

    def col(c):
        return (255, 255, 255, 255) if mono else c

    def ring(cx, cy, r_out, w, c):
        x0, y0 = P(cx - r_out, cy - r_out)
        x1, y1 = P(cx + r_out, cy + r_out)
        d.ellipse([x0, y0, x1, y1], outline=col(c), width=max(1, round(w * k)))

    def disc(cx, cy, r, c):
        x0, y0 = P(cx - r, cy - r)
        x1, y1 = P(cx + r, cy + r)
        d.ellipse([x0, y0, x1, y1], fill=col(c))

    def rrect(x0, y0, x1, y1, r, c):
        a, b = P(x0, y0), P(x1, y1)
        d.rounded_rectangle([a[0], a[1], b[0], b[1]], radius=r * k, fill=col(c))

    # Platine rose d'abord, la cyan passe par-dessus (comme l'original).
    ring(359.5, 235.5, 112.5, 12, PINK)
    disc(359.5, 235.5, 22.5, PINK)
    ring(153.5, 235.5, 112.5, 12, CYAN)
    disc(153.5, 235.5, 22.5, CYAN)
    rrect(112, 393, 401, 406, 6.5, TRACK if not mono else (255, 255, 255, 110))
    rrect(235, 371, 278, 428, 8, KNOB)
    return im.resize((size, size), Image.LANCZOS)


def main():
    # iOS / icône générique : fond plein, pas de transparence (exigé par l'App Store).
    draw_logo(1024).convert('RGB').save('assets/icon.png', optimize=True)
    # Android adaptatif : premier plan transparent dans la zone sûre (≈ 66 % du centre).
    draw_logo(1024, content_scale=0.6, background=False).save('assets/android-icon-foreground.png', optimize=True)
    Image.new('RGB', (1024, 1024), BG[:3]).save('assets/android-icon-background.png', optimize=True)
    draw_logo(1024, content_scale=0.6, background=False, mono=True).save('assets/android-icon-monochrome.png', optimize=True)
    # Écran de démarrage : logo seul sur fond transparent, la couleur vient de app.json.
    draw_logo(1024, content_scale=1.15, background=False).save('assets/splash-icon.png', optimize=True)
    draw_logo(48).save('assets/favicon.png', optimize=True)


if __name__ == '__main__':
    main()
