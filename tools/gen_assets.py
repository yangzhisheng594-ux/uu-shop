# -*- coding: utf-8 -*-
"""UU优选 线性 UI 图标生成器（tabBar / 功能图标）。

只生成线条图标 PNG，不生成任何商品图或真实图片素材；
商品图片由用户自行上传，页面用 .img-ph 占位块预留，assets/products 目录不参与生成。
改下面的 BLUE / GRAY 即可整体换色，脚本可重复运行。
"""
import math
import os
from PIL import Image, ImageDraw

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ASSETS = os.path.join(ROOT, 'miniprogram', 'assets')

BLUE = (64, 84, 168, 255)     # #4054A8 品牌靛青（docs/08-视觉系统.md）
GRAY = (115, 124, 138, 255)   # #737C8A 辅助文字灰（与 app.wxss / app.json 对齐）
SS = 4                        # 图标超采样倍率


class Pen:
    """以 81x81 设计坐标绘制，输出时统一缩放，保证线宽/圆角一致。"""

    def __init__(self, draw, scale):
        self.d = draw
        self.s = scale

    def _pts(self, pts):
        return [(int(round(x * self.s)), int(round(y * self.s))) for x, y in pts]

    def _box(self, box):
        return tuple(int(round(v * self.s)) for v in box)

    def stroke(self, pts, color=BLUE, w=4.2):
        p = self._pts(pts)
        self.d.line(p, fill=color, width=max(1, int(round(w * self.s))), joint='curve')
        r = w * self.s / 2
        for x, y in (p[0], p[-1]):
            self.d.ellipse([x - r, y - r, x + r, y + r], fill=color)

    def ellipse(self, box, color=BLUE, w=4.2, fill=None):
        self.d.ellipse(self._box(box), outline=color if fill is None else None,
                       fill=fill, width=max(1, int(round(w * self.s))))

    def rect(self, box, color=BLUE, w=4.2, r=0, fill=None):
        b = self._box(box)
        outline = color if fill is None else None
        width = max(1, int(round(w * self.s)))
        if r:
            self.d.rounded_rectangle(b, radius=r * self.s, outline=outline,
                                     fill=fill, width=width)
        else:
            self.d.rectangle(b, outline=outline, fill=fill, width=width)

    def poly(self, pts, color=BLUE, w=4.2, fill=None):
        p = self._pts(pts)
        if fill is not None:
            self.d.polygon(p, fill=fill)
        self.d.line(p + [p[0]], fill=color, width=max(1, int(round(w * self.s))), joint='curve')

    def arc(self, box, start, end, color=BLUE, w=4.2):
        self.d.arc(self._box(box), start, end, fill=color,
                   width=max(1, int(round(w * self.s))))


# ---------------------------------------------------------------- 图标定义（线性、无咖啡语义）
def i_home(p, c):
    p.stroke([(12, 38), (40, 14), (68, 38)], c)
    p.stroke([(20, 34), (20, 66), (60, 66), (60, 34)], c)
    p.stroke([(34, 66), (34, 52), (46, 52), (46, 66)], c, 3.6)


def i_cup(p, c):
    """点单入口：通用杯形（无吸管、无品牌腰封），仅表示「下单/选购」。"""
    p.rect((21, 22, 59, 29), c, r=3.5)
    p.stroke([(25, 29), (29, 65), (51, 65), (55, 29)], c)
    p.stroke([(26, 46), (54, 46)], c, 3.6)


def i_orders(p, c):
    p.rect((22, 15, 58, 68), c, r=6)
    p.stroke([(31, 31), (49, 31)], c, 3.6)
    p.stroke([(31, 42), (49, 42)], c, 3.6)
    p.stroke([(31, 54), (35, 58), (47, 46)], c, 3.6)


def i_profile(p, c):
    p.ellipse((32, 15, 49, 32), c)
    p.arc((18, 34, 62, 78), 180, 360, c)


def i_search(p, c):
    p.ellipse((15, 15, 47, 47), c)
    p.stroke([(44, 44), (64, 64)], c, 5)


def i_location(p, c):
    pts = []
    for deg in range(135, 406, 6):
        a = math.radians(deg)
        pts.append((40 + 16 * math.cos(a), 28 + 16 * math.sin(a)))
    pts.append((40, 66))
    p.poly(pts, c)
    p.ellipse((34, 22, 46, 34), c, 3.6)


def i_clock(p, c):
    p.ellipse((13, 13, 67, 67), c)
    p.stroke([(40, 23), (40, 41), (54, 49)], c, 4)


def i_cart(p, c):
    p.arc((29, 11, 51, 41), 180, 360, c)
    p.rect((17, 26, 63, 67), c, r=6)
    p.stroke([(30, 43), (50, 43)], c, 3.4)


def i_arrow_right(p, c):
    p.stroke([(31, 20), (51, 40), (31, 60)], c, 5)


def i_arrow_left(p, c):
    p.stroke([(49, 20), (29, 40), (49, 60)], c, 5)


def i_check(p, c):
    p.stroke([(18, 42), (33, 57), (62, 26)], c, 5)


def i_phone(p, c):
    p.rect((25, 9, 55, 71), c, r=7)
    p.stroke([(35, 16), (45, 16)], c, 3.4)
    p.ellipse((36, 60, 44, 68), c, 3)


def i_shop(p, c):
    p.stroke([(11, 31), (40, 12), (69, 31)], c)
    p.rect((17, 31, 63, 68), c, r=4)
    p.stroke([(34, 68), (34, 50), (46, 50), (46, 68)], c, 3.4)


def i_plus(p, c):
    p.stroke([(40, 19), (40, 61)], c, 5)
    p.stroke([(19, 40), (61, 40)], c, 5)


def i_minus(p, c):
    p.stroke([(19, 40), (61, 40)], c, 5)


def i_close(p, c):
    p.stroke([(25, 25), (56, 56)], c, 5)
    p.stroke([(56, 25), (25, 56)], c, 5)


def i_trash(p, c):
    p.stroke([(19, 26), (61, 26)], c)
    p.stroke([(31, 26), (31, 19), (49, 19), (49, 26)], c, 3.4)
    p.rect((25, 26, 55, 67), c, r=5)
    p.stroke([(35, 37), (35, 56)], c, 3.2)
    p.stroke([(45, 37), (45, 56)], c, 3.2)


def i_package(p, c):
    p.rect((13, 24, 67, 66), c, r=4)
    p.stroke([(13, 38), (67, 38)], c, 3.4)
    p.stroke([(40, 24), (40, 66)], c, 3.4)


def i_wallet(p, c):
    p.rect((12, 25, 66, 64), c, r=8)
    p.rect((44, 36, 70, 52), c, r=5)
    p.ellipse((52, 41, 58, 47), c, 0, fill=c)


def i_truck(p, c):
    p.rect((10, 25, 47, 53), c, r=4)
    p.poly([(47, 34), (60, 34), (69, 46), (69, 53), (47, 53)], c)
    p.ellipse((19, 51, 33, 65), c, 0, fill=c)
    p.ellipse((53, 51, 67, 65), c, 0, fill=c)
    p.stroke([(17, 33), (17, 45)], c, 3.2)


def i_calendar(p, c):
    p.rect((13, 20, 67, 67), c, r=7)
    p.stroke([(13, 34), (67, 34)], c, 3.6)
    p.stroke([(27, 13), (27, 25)], c, 4)
    p.stroke([(53, 13), (53, 25)], c, 4)
    p.ellipse((26, 44, 32, 50), c, 0, fill=c)
    p.ellipse((48, 44, 54, 50), c, 0, fill=c)


def i_empty(p, c):
    p.rect((23, 13, 57, 67), c, r=6)
    p.stroke([(31, 30), (49, 30)], c, 3.4)
    p.stroke([(31, 41), (49, 41)], c, 3.4)
    p.stroke([(31, 52), (42, 52)], c, 3.4)


def i_edit(p, c):
    p.stroke([(18, 62), (22, 46), (52, 16), (62, 26), (32, 56)], c)
    p.stroke([(46, 22), (56, 32)], c, 3.4)


def i_receipt(p, c):
    p.poly([(22, 12), (58, 12), (58, 68), (50, 62), (42, 68), (34, 62), (26, 68), (22, 68)], c)
    p.stroke([(30, 28), (50, 28)], c, 3.4)
    p.stroke([(30, 40), (50, 40)], c, 3.4)
    p.stroke([(30, 52), (43, 52)], c, 3.4)


def i_cat_drinks(p, c):
    """饮料分类：通用饮品杯，无吸管/无品牌语义。"""
    p.rect((23, 23, 57, 29), c, r=3)
    p.stroke([(27, 29), (31, 66), (49, 66), (53, 29)], c)
    p.stroke([(28, 45), (52, 45)], c, 3.2)


def i_cat_snacks(p, c):
    p.poly([(26, 17), (54, 17), (60, 66), (20, 66)], c)
    p.stroke([(24, 29), (56, 29)], c, 3.2)
    p.ellipse((34, 40, 46, 52), c, 3.2)


def i_cat_fresh(p, c):
    p.arc((16, 26, 64, 74), 180, 360, c)
    p.stroke([(16, 50), (64, 50)], c)
    p.stroke([(30, 30), (33, 43)], c, 3)
    p.stroke([(45, 28), (47, 41)], c, 3)


def i_cat_daily(p, c):
    p.rect((15, 18, 51, 64), c, r=5)
    p.stroke([(23, 30), (43, 30)], c, 3.2)
    p.stroke([(23, 40), (39, 40)], c, 3.2)
    p.stroke([(59, 15), (59, 60)], c, 4.4)
    p.poly([(55, 60), (63, 60), (59, 70)], c)


ICONS = {
    'cat-drinks': i_cat_drinks, 'cat-snacks': i_cat_snacks,
    'cat-fresh': i_cat_fresh, 'cat-daily': i_cat_daily,
    'home': i_home, 'cup': i_cup, 'orders': i_orders, 'profile': i_profile,
    'search': i_search, 'location': i_location, 'clock': i_clock, 'cart': i_cart,
    'arrow-right': i_arrow_right, 'arrow-left': i_arrow_left, 'check': i_check,
    'phone': i_phone, 'shop': i_shop, 'plus': i_plus, 'minus': i_minus,
    'close': i_close, 'trash': i_trash, 'package': i_package, 'wallet': i_wallet,
    'truck': i_truck, 'calendar': i_calendar, 'empty': i_empty, 'edit': i_edit,
    'receipt': i_receipt,
}


def render_icon(fn, color, size=96, design=81):
    scale = SS * size / design
    img = Image.new('RGBA', (int(design * scale), int(design * scale)), (0, 0, 0, 0))
    pen = Pen(ImageDraw.Draw(img), scale)
    fn(pen, color)
    return img.resize((size, size), Image.LANCZOS)


def main():
    """只写 assets/tab 与 assets/icon；不创建也不覆盖 assets/products。"""
    tab_dir = os.path.join(ASSETS, 'tab')
    icon_dir = os.path.join(ASSETS, 'icon')
    for d in (tab_dir, icon_dir):
        os.makedirs(d, exist_ok=True)

    for name in ('home', 'cup', 'orders', 'profile'):
        render_icon(ICONS[name], GRAY, 81, 81).save(os.path.join(tab_dir, name + '.png'))
        render_icon(ICONS[name], BLUE, 81, 81).save(os.path.join(tab_dir, name + '-active.png'))

    for name, fn in ICONS.items():
        render_icon(fn, BLUE, 96, 81).save(os.path.join(icon_dir, name + '.png'))
        render_icon(fn, GRAY, 96, 81).save(os.path.join(icon_dir, name + '-gray.png'))

    print('tab icons: 8, functional icons:', len(ICONS) * 2)
    print('assets ->', ASSETS)
    print('products: 跳过（图片由用户自行上传，使用 .img-ph 占位）')


if __name__ == '__main__':
    main()
