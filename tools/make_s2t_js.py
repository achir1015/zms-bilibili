"""產生 js/local/s2t.js：簡體→繁體（台灣用字）的字對照表，給線上版／手機版用（電腦版用 Python OpenCC）。
用法：python tools/make_s2t_js.py"""
import json
import os

import opencc

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
cc = opencc.OpenCC("s2twp")
m = {}
for cp in list(range(0x4E00, 0x9FFF + 1)) + list(range(0x3400, 0x4DBF + 1)):
    ch = chr(cp)
    t = cc.convert(ch)
    if t != ch and len(t) == 1:
        m[ch] = t
# 常見詞（字對字轉不準的）：用 OpenCC 轉整個詞
WORDS = ["视频", "软件", "网络", "信息", "数据", "程序", "文件", "内存", "鼠标", "打印", "默认", "设置", "用户", "服务器",
         "硬盘", "屏幕", "博客", "菜单", "项目", "质量", "支持", "运行", "函数", "变量", "对象", "字符串", "数组", "循环",
         "下载", "上传", "登录", "注册", "搜索", "收藏", "弹幕", "番剧", "投稿", "关注", "粉丝", "头发", "发现", "出发",
         "皇后", "以后", "后来", "里面", "这里", "哪里", "公里", "干净", "干活", "干部", "一面", "面条", "方面", "了解",
         "云计算", "人工智能", "编程", "代码", "调试", "接口", "模块", "源码", "开源", "系统", "操作系统", "计算机"]
phr = {}
for w in WORDS:
    t = cc.convert(w)
    if "".join(m.get(c, c) for c in w) != t:
        phr[w] = t
out = os.path.join(HERE, "js", "local", "s2t.js")
with open(out, "w", encoding="utf-8", newline="\n") as f:
    f.write("/* 簡體→繁體（台灣用字）對照表：tools/make_s2t_js.py 由 OpenCC s2twp 產生，請勿手動修改。 */\n")
    f.write("(function (g) {\n  'use strict';\n")
    f.write("  const C = " + json.dumps("".join(m.keys()), ensure_ascii=False) + ";\n")
    f.write("  const T = " + json.dumps("".join(m.values()), ensure_ascii=False) + ";\n")
    f.write("  const P = " + json.dumps(phr, ensure_ascii=False) + ";\n")
    f.write("""  let map = null;
  const words = Object.keys(P).sort((a, b) => b.length - a.length);
  g.s2t = function (s) {
    if (!s) return s;
    if (!map) { map = new Map(); const c = Array.from(C), t = Array.from(T); for (let i = 0; i < c.length; i++) map.set(c[i], t[i]); }
    for (const w of words) if (s.indexOf(w) >= 0) s = s.split(w).join(P[w]);
    let o = '';
    for (const ch of s) o += map.get(ch) || ch;
    return o;
  };
})(window);
""")
print(len(m), "字", len(phr), "詞", os.path.getsize(out), "bytes")
