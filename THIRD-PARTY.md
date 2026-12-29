# 第三方代码

## style-profiler

[server/services/ranks.ts](server/services/ranks.ts) 的秩检验与多项比较校正参照 [SuTang-vain/style-profiler](https://github.com/SuTang-vain/style-profiler) 的 `discriminate.py` 改写。

    MIT License

    Copyright (c) 2026 SuTang-vain

    Permission is hereby granted, free of charge, to any person obtaining a copy
    of this software and associated documentation files (the "Software"), to deal
    in the Software without restriction, including without limitation the rights
    to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
    copies of the Software, and to permit persons to whom the Software is
    furnished to do so, subject to the following conditions:

    The above copyright notice and this permission notice shall be included in all
    copies or substantial portions of the Software.

    THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
    IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
    FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
    AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
    LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
    OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
    SOFTWARE.

## 在线体验版附带的组件

以下组件通过 npm 安装，构建体验版时会一起发布，许可全文写入 `demo-dist/assets/LICENSES.txt`。

- [driver.js](https://github.com/kamranahmedse/driver.js)，MIT，用于新手引导
- [SQLite WASM](https://github.com/sqlite/sqlite-wasm)，Apache-2.0，用于在浏览器中保存示例文库
- [jsdiff](https://github.com/kpdecker/jsdiff)，BSD-3-Clause，用于比较文本，完整版也使用
