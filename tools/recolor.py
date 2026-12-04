"""把三端 CSS/WXSS/HTML/JSON 里的旧色值迁移到统一色板（docs/08-视觉系统.md）。

用法：python tools/recolor.py
可重复执行（映射目标不在源键中，幂等）。
"""
import io
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# 旧色值(忽略大小写) -> 新色值
MAP = {
    # 品牌
    '#003B9E': '#4054A8', '#00317F': '#35468D', '#003080': '#35468D',
    '#002A73': '#2A3872', '#415275': '#2E3D78', '#1D4ED8': '#4054A8',
    # 品牌浅底 / 浅边
    '#EDF2FB': '#EEF1FA', '#EAF0FA': '#EEF1FA', '#EAF1FB': '#EEF1FA',
    '#F2F7FF': '#EEF1FA', '#F1F6FE': '#EEF1FA', '#F5F8FE': '#EEF1FA',
    '#D6E2F7': '#DCE3F3', '#CFDDF5': '#DCE3F3', '#E1EAF9': '#DCE3F3',
    '#D9E1EF': '#DCE3F3', '#C3CEE0': '#B9C6E6',
    # 正文与次要
    '#111315': '#161A20', '#1B2430': '#161A20', '#1A1D21': '#161A20',
    '#1f2937': '#161A20', '#4b5563': '#4E5664',
    '#5B6168': '#4E5664', '#5B6675': '#4E5664', '#6B7075': '#4E5664',
    '#71767C': '#6B7482', '#8A94A2': '#6B7482', '#8A9098': '#6B7482',
    '#737C8A': '#6B7482', '#6B7280': '#6B7482',
    '#9AA0A6': '#9AA1AD', '#A4AAB2': '#9AA1AD', '#A4ADBA': '#9AA1AD',
    # 分隔线 / 描边
    '#EFF1F4': '#E7EAEF', '#E9ECF1': '#E7EAEF', '#e5e7eb': '#E7EAEF',
    '#E5E7EB': '#E7EAEF', '#D5DAE1': '#D6DBE3', '#D5DCE6': '#D6DBE3',
    '#E2E6EC': '#D6DBE3', '#DDE1E7': '#D6DBE3', '#EEF0F3': '#E7EAEF',
    # 页面底色 / 浅灰块
    '#F5F6F8': '#F5F7FA', '#f5f6f8': '#F5F7FA', '#F2F3F5': '#F5F7FA',
    '#fafbfc': '#F5F7FA', '#f8fafc': '#F5F7FA',
    '#F4F5F7': '#EFF1F5', '#F3F5F8': '#EFF1F5', '#F1F2F4': '#EFF1F5',
    # 语义色
    '#A33A3A': '#C0392B', '#9B2C2C': '#C0392B', '#b91c1c': '#C0392B',
    '#FFF8F8': '#FDEEEC', '#fdf2f2': '#FDEEEC', '#F1D6D6': '#F3C9C4',
    '#f0c9c9': '#F3C9C4',
    '#9A5B00': '#9A6700', '#B45309': '#9A6700',
    '#FFF6E8': '#FFF6E6', '#FFF4E5': '#FFF6E6',
    '#F6E0B8': '#F1DDB2', '#FDE3BE': '#F1DDB2',
    '#177245': '#1F7A52', '#15803D': '#1F7A52',
    '#EAF7F0': '#E8F4EE', '#E9F5EC': '#E8F4EE',
    '#CDEBD9': '#C6E3D4', '#CFE7D5': '#C6E3D4',
    '#6D28D9': '#3E6B82', '#0F766E': '#3E6B82',
    '#F7F7F8': '#F5F7FA', '#FCFCFD': '#F5F7FA',
    '#E2E8F2': '#DCE3F3', '#C6D8F4': '#DCE3F3',
    '#F2F4F7': '#EFF1F5', '#EDEEEF': '#E7EAEF',
    '#E3E5E8': '#E7EAEF', '#E2E5E9': '#E7EAEF',
    '#FBF5EC': '#FFF6E6', '#EBD9C0': '#F1DDB2',
    '#F0C9C9': '#F3C9C4',
    '#C9D8F2': '#DCE3F3', '#C6D8F4': '#DCE3F3',
    '#2B3138': '#161A20', '#4A5158': '#4E5664',
    '#B4BAC2': '#9AA1AD', '#DDE2E9': '#D6DBE3',
    '#A76119': '#9A6700', '#D93025': '#C0392B',
    '#F1EDFB': '#EAF1F5', '#E7F4F2': '#EAF1F5',
    '#E1D8F6': '#C8DCE7', '#CFE9E4': '#C8DCE7',
}

EXTS = ('.wxss', '.wxml', '.css', '.html', '.json', '.js')
SKIP_DIRS = {'node_modules', 'public', '.git', 'data'}

changed = []
for base in ('miniprogram', 'runner-miniprogram', 'admin-web', 'runner-preview'):
    for dirpath, dirnames, filenames in os.walk(os.path.join(ROOT, base)):
        dirnames[:] = [d for d in dirnames if d not in SKIP_DIRS]
        for name in filenames:
            if not name.endswith(EXTS) or name == 'recolor.py':
                continue
            path = os.path.join(dirpath, name)
            src = io.open(path, encoding='utf-8').read()
            out = src
            for old, new in MAP.items():
                out = out.replace(old, new)
                out = out.replace(old.lower(), new)
            if out != src:
                io.open(path, 'w', encoding='utf-8', newline='\n').write(out)
                changed.append(os.path.relpath(path, ROOT))

print('已迁移 %d 个文件' % len(changed))
for item in changed:
    print('  ' + item)
