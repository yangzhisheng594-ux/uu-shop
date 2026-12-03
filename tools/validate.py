# -*- coding: utf-8 -*-
"""UU优选 小程序静态校验。

覆盖：页面四件套 / JSON / 资源引用 / require / JS 语法，以及
app.json 配置一致性、页面标题、WXML 事件方法与 wx:key、WXSS 本地资源。
任何检查失败都打印明确中文错误并以非 0 退出码结束。
"""
import json
import os
import re
import subprocess
import sys

ROOT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'miniprogram')
problems = []


def add(message):
    problems.append(message)


def read_text(path):
    with open(path, encoding='utf-8') as fh:
        return fh.read()


app_path = os.path.join(ROOT, 'app.json')
try:
    app = json.load(open(app_path, encoding='utf-8'))
except Exception as exc:
    print('app.json 解析失败: %s' % exc)
    sys.exit(1)

if not isinstance(app, dict):
    print('app.json 顶层必须是对象')
    sys.exit(1)

# ---------------------------------------------------------------- app.json 页面
pages = app.get('pages')
if not isinstance(pages, list) or not pages:
    add('app.json 的 pages 必须是非空数组')
    pages = []
seen_pages = set()
for page in pages:
    if not isinstance(page, str) or not page.strip():
        add('app.json 的 pages 含非法页面路径: %r' % (page,))
        continue
    if page in seen_pages:
        add('app.json 的 pages 存在重复页面: ' + page)
    seen_pages.add(page)
    if page.startswith('/') or '\\' in page:
        add('页面路径必须是相对路径且用 / 分隔: ' + page)
    for ext in ('.js', '.json', '.wxml', '.wxss'):
        f = os.path.join(ROOT, page + ext)
        if not os.path.exists(f):
            add('缺少页面文件: ' + os.path.relpath(f, ROOT))

sitemap = app.get('sitemapLocation')
if isinstance(sitemap, str) and sitemap and not os.path.exists(os.path.join(ROOT, sitemap)):
    add('sitemapLocation 指向的文件不存在: ' + sitemap)

window = app.get('window')
if isinstance(window, dict):
    title = window.get('navigationBarTitleText')
    if not (isinstance(title, str) and title.strip()):
        add('app.json 的 window.navigationBarTitleText 缺失或为空')

# ---------------------------------------------------------------- tabBar
tabbar = app.get('tabBar')
if tabbar is not None:
    if not isinstance(tabbar, dict):
        add('app.json 的 tabBar 必须是对象')
    else:
        tabs = tabbar.get('list')
        if not isinstance(tabs, list) or not (2 <= len(tabs) <= 5):
            add('tabBar.list 应为 2~5 个条目')
        else:
            for i, tab in enumerate(tabs):
                label = 'tabBar.list[%d]' % i
                if not isinstance(tab, dict):
                    add(label + ' 必须是对象')
                    continue
                page_path = tab.get('pagePath')
                if not (isinstance(page_path, str) and page_path):
                    add(label + ' 缺少有效的 pagePath')
                else:
                    if page_path not in seen_pages:
                        add(label + ' 的 pagePath 未在 pages 中注册: ' + page_path)
                    for ext in ('.js', '.json', '.wxml', '.wxss'):
                        f = os.path.join(ROOT, page_path + ext)
                        if not os.path.exists(f):
                            add(label + ' 缺少页面文件: ' + os.path.relpath(f, ROOT))
                if not (isinstance(tab.get('text'), str) and tab['text'].strip()):
                    add(label + ' 缺少 text')
                for key in ('iconPath', 'selectedIconPath'):
                    icon = tab.get(key)
                    if not (isinstance(icon, str) and icon):
                        add(label + ' 缺少 ' + key)
                        continue
                    if not os.path.exists(os.path.join(ROOT, icon.lstrip('/'))):
                        add(label + ' 缺少图标文件: ' + icon)

# 页面 JSON 标题
for page in pages:
    if not isinstance(page, str):
        continue
    jf = os.path.join(ROOT, page + '.json')
    if not os.path.exists(jf):
        continue  # 缺文件已在上文报告
    try:
        data = json.load(open(jf, encoding='utf-8'))
    except Exception:
        continue  # 解析失败已在遍历中报告
    if isinstance(data, dict):
        title = data.get('navigationBarTitleText')
        if not (isinstance(title, str) and title.strip()):
            add('页面 JSON 缺少 navigationBarTitleText: ' + page + '.json')

# ---------------------------------------------------------------- 遍历文件
asset_re = re.compile(r'/assets/[A-Za-z0-9_\-/\.]+\.(?:png|jpg|jpeg|gif|svg|webp)', re.I)
req_re = re.compile(r"require\(['\"]([^'\"]+)['\"]\)")
url_re = re.compile(r"url\(\s*['\"]?([^'\")]+)['\"]?\s*\)", re.I)
asset_ext_re = re.compile(r'\.(?:png|jpe?g|gif|svg|webp|bmp|ttf|woff2?|eot)$', re.I)

js_files = []
wxml_files = []

for dirpath, dirs, files in os.walk(ROOT):
    for fn in files:
        path = os.path.join(dirpath, fn)
        rel = os.path.relpath(path, ROOT)
        if fn.endswith('.json'):
            try:
                json.load(open(path, encoding='utf-8'))
            except Exception as exc:
                add('JSON 解析失败: %s (%s)' % (rel, exc))
        if fn.endswith(('.wxml', '.wxss', '.js', '.json')):
            text = read_text(path)
            for asset in asset_re.findall(text):
                if not os.path.exists(os.path.join(ROOT, asset.lstrip('/'))):
                    add('资源不存在: %s <- %s' % (asset, rel))
        if fn.endswith('.wxss'):
            text = read_text(path)
            for match in url_re.finditer(text):
                raw = match.group(1).strip()
                if not raw or raw.startswith(('data:', 'http://', 'https://', '//', '#')):
                    continue
                local = raw.split('?')[0].split('#')[0]
                if not asset_ext_re.search(local):
                    continue  # 非静态资源，保守跳过
                target = os.path.join(ROOT, local.lstrip('/')) if local.startswith('/') else os.path.join(dirpath, local)
                if not os.path.exists(target):
                    add('WXSS 引用的本地资源不存在: %s <- %s' % (raw, rel))
        if fn.endswith('.js'):
            js_files.append(path)
            text = read_text(path)
            for mod in req_re.findall(text):
                if not mod.startswith('.'):
                    continue
                target = os.path.normpath(os.path.join(dirpath, mod))
                if not (os.path.exists(target) or os.path.exists(target + '.js')):
                    add('require 目标不存在: %s <- %s' % (mod, rel))
        if fn.endswith('.wxml'):
            wxml_files.append(path)

# ---------------------------------------------------------------- WXML 结构
mustache_re = re.compile(r'\{\{[\s\S]*?\}\}')
tag_re = re.compile(r'<[a-zA-Z][\w-]*[\s\S]*?>')
event_re = re.compile(r'''(?:^|\s)(?:bind|catch):?[a-zA-Z]+\s*=\s*["']([^"']+)["']''')
wxkey_re = re.compile(r'''\bwx:key\s*=\s*["'][^"']+["']''')
name_re = re.compile(r'^[A-Za-z_$][\w$]*$')


def page_definitions(js_text):
    """保守地收集页面 JS 中定义的方法名。"""
    names = set()
    for pattern in (
        r'(?:^|\n)\s*(?:async\s+)?([A-Za-z_$][\w$]*)\s*\(',
        r'(?:^|\n)\s*([A-Za-z_$][\w$]*)\s*:',
        r'\bthis\.([A-Za-z_$][\w$]*)\s*=',
        r'\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=',
        r'\b([A-Za-z_$][\w$]*)\s*:\s*(?:function\b|\()',
    ):
        for match in re.finditer(pattern, js_text):
            names.add(match.group(1))
    return names


for path in wxml_files:
    rel = os.path.relpath(path, ROOT)
    text = read_text(path)
    # 去掉 mustache 内容，避免表达式中的 > 干扰标签匹配
    clean = mustache_re.sub('__EXPR__', text)
    for tag in tag_re.findall(clean):
        if re.search(r'\bwx:for\s*=', tag) and not wxkey_re.search(tag):
            add('WXML 的 wx:for 缺少 wx:key: %s (%s)' % (rel, tag.strip()[:100]))

    js_path = path[:-5] + '.js'
    if not os.path.exists(js_path):
        continue  # 缺 JS 已报告，跳过事件检查
    definitions = page_definitions(read_text(js_path))
    for handler in event_re.findall(text):
        handler = handler.strip()
        if not name_re.match(handler):
            continue  # 表达式等复杂写法：保守跳过
        if handler not in definitions:
            add('WXML 事件方法未在页面 JS 中定义: %s -> %s (%s)'
                % (rel, handler, os.path.relpath(js_path, ROOT)))

# ---------------------------------------------------------------- JS 语法
for path in js_files:
    result = subprocess.run(['node', '--check', path], capture_output=True, text=True)
    if result.returncode != 0:
        add('JS 语法错误: %s\n%s' % (os.path.relpath(path, ROOT), result.stderr.strip()))

print('校验文件: %d 个 JS / %d 个页面 / %d 个 WXML' % (len(js_files), len(pages), len(wxml_files)))
if problems:
    print('发现 %d 个问题:' % len(problems))
    for problem in problems:
        print(' -', problem)
    sys.exit(1)
print('全部通过')
