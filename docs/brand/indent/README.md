# 一格 · Indent

![一格的中文标志、深色背景英文标志和应用图标](preview.png)

第一行从第 4 个单位起笔，第二行从第 7 个单位起笔。两者相差 3 个单位，恰好是左上角那个方块的边长。方块与下方的竖笔组成小写 i，左下的转角沿着最末一行收笔。

## 选用标志

| 用途 | 浅色背景 | 深色背景 |
| --- | --- | --- |
| 独立图形 | [SVG](svg/indent.svg) · [PNG](png/indent.png) | [SVG](svg/indent-dark.svg) · [PNG](png/indent-dark.png) |
| 中文横排 | [SVG](svg/indent-zh.svg) · [PNG](png/indent-zh.png) | [SVG](svg/indent-zh-dark.svg) · [PNG](png/indent-zh-dark.png) |
| 英文横排 | [SVG](svg/indent-en.svg) · [PNG](png/indent-en.png) | [SVG](svg/indent-en-dark.svg) · [PNG](png/indent-en-dark.png) |
| 中英组合 | [SVG](svg/indent-bilingual.svg) · [PNG](png/indent-bilingual.png) | [SVG](svg/indent-bilingual-dark.svg) · [PNG](png/indent-bilingual-dark.png) |

- [单色图形](svg/indent-mono.svg)适于黑白输出和只允许一种颜色的界面。[透明 PNG](png/indent-mono.png)
- [应用图标](svg/app-icon.svg)采用米白底和连续圆角。另备 [1024 × 1024 PNG](png/app-icon.png)，四角透明。
- [浏览器标签图标](svg/favicon.svg)能随系统明暗模式换色。另备 [16 px](png/favicon-16.png) 和 [32 px](png/favicon-32.png) 两款浅底用 PNG。小图标专门对齐像素边界。

## 使用建议

常规图形的宽高比为 17∶14。等比缩放，四周建议留出至少一个朱红方块的宽度。编辑器顶栏可选 20 px 宽的独立图形，保留旁边工作区名称的可读性。中英文字标全部使用矢量路径，无需安装字体。

浅色背景使用墨蓝 `#19293A` 和朱红 `#F15A39`。深色背景使用米白 `#FCF9F3` 和较亮的朱红 `#FF7654`。正式应用的界面色板、托盘纸卡层次与朱红使用边界见 [视觉与配色规范](palette.md)。

## 设计来源

[概念图](concept.png)由内置 imagegen 生成。交付稿按几何网格另行绘制，统一了缩进量和方块边长，并单独绘制中英文字形。原始提示词如下。

```text
Use case: logo-brand
Design one timeless, distinctive geometric symbol for 一格 / Indent, a quiet, beautifully made outline notebook. Symbol ONLY, no wordmark, no letters printed underneath. Square composition on a uniform warm porcelain white background. An original East Asian modernist printer's mark. Bring the silhouette of a lowercase i together with the rhythm of one indented line of type. 
The compact square symbol is built out of exactly four solid shapes, cut like one family of bold broad strokes: 
• a single small vermilion orange SQUARE dot at the top left. It is exactly one grid cell, like a tiny seal on a page. No design inside that square.
• under the dot, a very dark blue-black vertical stem which flows smoothly around one generous rounded bottom-left corner, extending all the way across the base to the right as a broad horizontal foot. This is one continuous L-shaped stroke, like the foot of a typographic i.
• a long dark ink horizontal band to the RIGHT of the square, top aligned to it, going to the right edge.
• one shorter dark ink horizontal band on the MIDDLE row, clearly indented one step further to the right than the top band. All three horizontal right endpoints line up. Leave a crisp stepped opening of white space in the middle of the symbol.
Strong black silhouette with elegant optical compensation. Consistent heavy rectangular stroke weight, flat cut terminals, almost square corners everywhere except for the beautiful radius at the bend of the foot. Quiet, balanced density, just enough white between the strokes. Memorable even at 16px. Center precisely, mark about 58% of the canvas width with generous unbroken margin. Perfectly flat vector-style artwork in exactly two print colors, ink midnight #19293A and red orange #F15A39, on plain off-white. No frame, no outline around the overall design, no app tile, no grids, no perspective, no shading, no mockups, no text or type, no other elements.
```
