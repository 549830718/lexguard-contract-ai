"""
法盾智审（LexGuard AI）2分钟电脑实操录屏短视频自动录制与配音合成器
- edge-tts (zh-CN-XiaoxiaoNeural) 生成自然播音级中文旁白（精准控时在 ~120 秒 = 2分钟）
- Playwright + Microsoft Edge + CDP Page.startScreencast 1920x1080 高清无模糊采集实操画面
- ffmpeg 合成 H.264 + AAC + 同步中文字幕 MP4（兼容微信/Windows/Mac/浏览器播放）
"""
import asyncio
import base64
import functools
import http.server
import re
import shutil
import socketserver
import subprocess
import threading
import time
from pathlib import Path

import edge_tts
import imageio_ffmpeg
from playwright.sync_api import sync_playwright

ROOT = Path(r"C:\Users\Administrator\.gemini\antigravity\scratch\lexguard-contract-ai")
DIST = ROOT / "dist"
DELIV = ROOT / "deliverables"
TMP = Path(r"C:\Users\Administrator\.gemini\antigravity\brain\0da722bc-3791-4712-b66c-8ed2241aa4ec\scratch\video_build")
TMP.mkdir(parents=True, exist_ok=True)
OUT_MP4 = DELIV / "0331_法盾智审_实操演示视频_带配音.mp4"
FFMPEG = imageio_ffmpeg.get_ffmpeg_exe()
VOICE = "zh-CN-XiaoxiaoNeural"
PAD_SEC = 0.35

SCENES = [
    {
        "id": "s1",
        "title": "产品概览",
        "text": "大家好，这是作业编号零三三一的实操成果：法盾智审，面向法务与采购的合同风险审阅智能体。上传合同、报价单或协议后，自动识别付款、交付、违约、知识产权与数据合规五大维度风险。",
        "subs": [
            "法盾智审 LexGuard AI（作业编号 0331）—— 合同与业务文档风险审阅智能体",
            "自动识别付款条件、交付责任、违约条款、知识产权及数据合规五大维度高风险",
        ],
    },
    {
        "id": "s2",
        "title": "多格式上传与量化定位",
        "text": "支持上传 Word、PDF 与表格报价单。比如导入脱敏 IT 报价单，系统毫秒级识别文档类型并提取标的额。回到采购合同，左右分栏自动换算八成预付超红线与年化违约金，点击风险卡片即可脉冲高亮定位原文。",
        "subs": [
            "支持上传 DOCX / PDF / XLSX 报价单，毫秒级自动识别文档类型与标的额",
            "左右分栏量化校验 80% 预付超红线、年化 182.5% 违约金，点击联动定位原文",
        ],
    },
    {
        "id": "s3",
        "title": "红线修改建议与缺失条款",
        "text": "每条风险均提供可直接替换的红线修订稿、法规依据与谈判底线，支持一键采纳。切换到缺失条款提醒，自动排查漏写的保密、数据销毁与安全通报义务，并支持导出修订稿、CSV 清单和可打印报告。",
        "subs": [
            "每条风险附带红线修订条款、法规依据与谈判底线，支持一键采纳至修订稿",
            "缺失条款提醒严防漏看保密、数据销毁与泄露通报，支持多格式报告一键导出",
        ],
    },
    {
        "id": "s4",
        "title": "四大企业立场对比",
        "text": "内置甲方采购、乙方供应、法务合规强审与双边平衡四大立场。以这份数据合作协议为例，四立场实时对比清晰可见：乙方视角锁定背靠背一百二十天账期与背景源码流失；合规视角最高权重聚焦敏感信息与数据跨境。",
        "subs": [
            "四大企业立场动态定级：四立场同文实时对比，清晰呈现不同角色风险焦点",
            "乙方视角聚焦背靠背 120 天账期与背景 IP 流失，合规视角锁定数据出境红线",
        ],
    },
    {
        "id": "s5",
        "title": "规则配置中心",
        "text": "在规则配置中心，团队可随时拖动滑块调节七项量化红线与六大维度权重，对三十九条规则独立启停或覆盖定级，还能新建企业专属规则并导入导出 JSON 规则包，修改实时生效。",
        "subs": [
            "可视化配置 7 项参数化红线阈值与 6 大维度权重，39 条内置规则独立启停定级",
            "支持新建企业专属审阅规则与 JSON 规则包导入导出，全部配置实时持久化生效",
        ],
    },
    {
        "id": "s6",
        "title": "异常文档稳定性压测",
        "text": "针对异常文档稳定性，前置体检流水线可自动清洗扫描件 OCR 断字空格、页眉页脚与硬换行，修复后依然精准命中全部高危条款；面对严重乱码或伪装后缀文件，系统安全降级或精准拦截，零崩溃零误报。",
        "subs": [
            "异常文档稳定性压测：扫描件 OCR 断字、页眉页脚与硬换行自动清洗并准确审阅",
            "面对严重乱码、0 字节或伪装后缀假文件安全降级/阻断，全程零崩溃零误报",
        ],
    },
    {
        "id": "s7",
        "title": "隐私优先与在线体验",
        "text": "智能体默认纯本地引擎毫秒级运行、合同零外泄，也支持可选接入主流大模型深度复核。欢迎通过公开在线链接直接体验，谢谢观看！",
        "subs": [
            "默认纯本地确定性引擎零隐私外泄，支持可选接入 DeepSeek/通义千问/OpenAI 复核",
            "公开在线链接：https://549830718.github.io/lexguard-contract-ai/  感谢观看！",
        ],
    },
]


def get_audio_duration(path: Path) -> float:
    proc = subprocess.run([FFMPEG, "-i", str(path)], capture_output=True, text=True, encoding="utf-8", errors="ignore")
    m = re.search(r"Duration:\s*(\d+):(\d+):(\d+\.\d+)", proc.stderr)
    if not m:
        return 12.0
    return int(m.group(1)) * 3600 + int(m.group(2)) * 60 + float(m.group(3))


async def generate_all_tts():
    durations = []
    for sc in SCENES:
        mp3 = TMP / f"{sc['id']}_v2.mp3"
        if not mp3.exists() or mp3.stat().st_size < 1000:
            last_err = None
            for attempt in range(1, 6):
                try:
                    comm = edge_tts.Communicate(sc["text"], VOICE, rate="+13%")
                    await comm.save(str(mp3))
                    last_err = None
                    break
                except Exception as e:
                    last_err = e
                    print(f"TTS {sc['id']} attempt {attempt} failed: {e}", flush=True)
                    await asyncio.sleep(1.5 * attempt)
            if last_err is not None:
                raise last_err
            await asyncio.sleep(0.8)
        dur = get_audio_duration(mp3)
        durations.append(dur)
        print(f"TTS {sc['id']} ({sc['title']}): {dur:.2f}s", flush=True)
    return durations


def fmt_ass_time(sec: float) -> str:
    h = int(sec // 3600)
    m = int((sec % 3600) // 60)
    s = sec % 60
    return f"{h}:{m:02d}:{s:05.2f}"


def write_ass_subtitles(durations: list[float], ass_path: Path):
    header = """[Script Info]
ScriptType: v4.00+
PlayResX: 1920
PlayResY: 1080
WrapStyle: 0

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Sub,Microsoft YaHei,32,&H00FFFFFF,&H000000FF,&H300B1220,&HC80B1220,1,0,0,0,100,100,1,0,3,11,0,2,80,80,32,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
"""
    events = []
    cursor = 0.0
    for sc, dur in zip(SCENES, durations):
        lines = sc["subs"]
        seg_dur = dur / len(lines)
        for i, line in enumerate(lines):
            t0 = cursor + i * seg_dur + 0.05
            t1 = cursor + (i + 1) * seg_dur - 0.05
            events.append(f"Dialogue: 0,{fmt_ass_time(t0)},{fmt_ass_time(t1)},Sub,,0,0,0,,{line}")
        cursor += dur + PAD_SEC
    ass_path.write_text(header + "\n".join(events) + "\n", encoding="utf-8")


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, format, *args):
        pass


def start_server():
    handler = functools.partial(QuietHandler, directory=str(DIST))
    httpd = socketserver.TCPServer(("127.0.0.1", 0), handler)
    port = httpd.server_address[1]
    t = threading.Thread(target=httpd.serve_forever, daemon=True)
    t.start()
    return httpd, port


CURSOR_JS = """
(() => {
  if (document.getElementById('demo-cursor')) return;
  const dot = document.createElement('div');
  dot.id = 'demo-cursor';
  Object.assign(dot.style, {
    position: 'fixed', left: '960px', top: '450px', width: '22px', height: '22px',
    borderRadius: '50%', background: 'rgba(37, 99, 235, 0.28)', border: '2.5px solid #2563EB',
    pointerEvents: 'none', zIndex: '999999', transform: 'translate(-50%, -50%)',
    transition: 'left 0.35s cubic-bezier(.22,1,.36,1), top 0.35s cubic-bezier(.22,1,.36,1), transform 0.12s ease',
    boxShadow: '0 0 12px rgba(37,99,235,0.45)'
  });
  document.body.appendChild(dot);
  window.__moveCursor = (x, y) => {
    dot.style.left = x + 'px';
    dot.style.top = y + 'px';
  };
  window.__clickPulse = (x, y) => {
    dot.style.left = x + 'px';
    dot.style.top = y + 'px';
    dot.style.transform = 'translate(-50%, -50%) scale(0.72)';
    setTimeout(() => { dot.style.transform = 'translate(-50%, -50%) scale(1)'; }, 150);
    const ring = document.createElement('div');
    Object.assign(ring.style, {
      position: 'fixed', left: x + 'px', top: y + 'px', width: '16px', height: '16px',
      borderRadius: '50%', border: '2.5px solid #2563EB', pointerEvents: 'none', zIndex: '999998',
      transform: 'translate(-50%, -50%)', opacity: '0.95',
      transition: 'width 0.42s ease-out, height 0.42s ease-out, opacity 0.42s ease-out'
    });
    document.body.appendChild(ring);
    requestAnimationFrame(() => { ring.style.width = '54px'; ring.style.height = '54px'; ring.style.opacity = '0'; });
    setTimeout(() => ring.remove(), 450);
  };
})();
"""


def smooth_click(page, locator, pause_after=0.55):
    box = locator.bounding_box()
    if box:
        x = box["x"] + box["width"] / 2
        y = box["y"] + box["height"] / 2
        page.evaluate("([x,y]) => window.__moveCursor && window.__moveCursor(x,y)", [x, y])
        page.wait_for_timeout(360)
        page.evaluate("([x,y]) => window.__clickPulse && window.__clickPulse(x,y)", [x, y])
    locator.click()
    page.wait_for_timeout(int(pause_after * 1000))


def smooth_scroll(page, target_y: int, steps: int = 10, duration: float = 0.55):
    cur_y = page.evaluate("window.scrollY")
    for i in range(1, steps + 1):
        y = cur_y + (target_y - cur_y) * (i / steps)
        page.evaluate(f"window.scrollTo(0, {int(y)})")
        page.wait_for_timeout(int((duration / steps) * 1000))


def wait_until(page, scene_start: float, target_elapsed: float):
    while True:
        rem = target_elapsed - (time.perf_counter() - scene_start)
        if rem <= 0.05:
            break
        page.wait_for_timeout(min(250, int(rem * 1000)))


def record_cdp_frames(durations: list[float]) -> tuple[Path, float]:
    httpd, port = start_server()
    url = f"http://127.0.0.1:{port}/"
    frames_dir = TMP / "cdp_frames"
    if frames_dir.exists():
        shutil.rmtree(frames_dir)
    frames_dir.mkdir(parents=True, exist_ok=True)

    frames: list[tuple[float, Path]] = []
    rec_t0 = [0.0]

    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(
                executable_path=r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
                headless=True,
                args=["--disable-gpu", "--no-sandbox"],
            )
            ctx = browser.new_context(viewport={"width": 1920, "height": 1080})
            page = ctx.new_page()
            cdp = ctx.new_cdp_session(page)

            page.goto(url, wait_until="networkidle")
            page.evaluate(CURSOR_JS)
            page.wait_for_timeout(350)

            def on_frame(params):
                sid = params["sessionId"]
                try:
                    cdp.send("Page.screencastFrameAck", {"sessionId": sid})
                except Exception:
                    pass
                ts = time.perf_counter() - rec_t0[0]
                if ts < 0:
                    ts = 0.0
                fpath = frames_dir / f"f_{len(frames):05d}.jpg"
                fpath.write_bytes(base64.b64decode(params["data"]))
                frames.append((ts, fpath))

            cdp.on("Page.screencastFrame", on_frame)
            rec_t0[0] = time.perf_counter()
            cdp.send("Page.startScreencast", {"format": "jpeg", "quality": 90, "maxWidth": 1920, "maxHeight": 1080, "everyNthFrame": 1})

            # ---- Scene 1: 产品概览 ----
            t0 = time.perf_counter()
            d = durations[0] + PAD_SEC
            page.evaluate("window.__moveCursor(420, 440)")
            page.wait_for_timeout(1400)
            page.evaluate("window.__moveCursor(960, 450)")
            page.wait_for_timeout(1800)
            page.evaluate("window.__moveCursor(1480, 450)")
            page.wait_for_timeout(1800)
            page.evaluate("window.__moveCursor(1160, 170)")
            wait_until(page, t0, d)

            # ---- Scene 2: 上传 Word 报价单 + 切回 SaaS 合同联读定位 ----
            t0 = time.perf_counter()
            d = durations[1] + PAD_SEC
            docx2 = str(ROOT / "deliverables" / "samples" / "样例2_年度IT算力服务器硬件及运维服务报价单_脱敏版.docx")
            btn_up = page.get_by_role("button", name="上传合同 / 报价单 / 协议")
            box = btn_up.bounding_box()
            if box:
                page.evaluate("([x,y]) => window.__clickPulse(x,y)", [box["x"] + box["width"] / 2, box["y"] + box["height"] / 2])
            page.locator("input[type='file']").first.set_input_files(docx2)
            page.wait_for_timeout(3200)
            smooth_click(page, page.get_by_role("button", name="样例1 · 采购合同"), 1.0)
            smooth_scroll(page, 540, 12, 0.7)
            page.wait_for_timeout(1200)
            loc_btns = page.locator("article button:has-text('2.')")
            if loc_btns.count() > 0:
                smooth_click(page, loc_btns.first, 1.8)
            else:
                smooth_click(page, page.locator("article button").first, 1.8)
            wait_until(page, t0, d)

            # ---- Scene 3: 红线修订、采纳建议与缺失条款 ----
            t0 = time.perf_counter()
            d = durations[2] + PAD_SEC
            adopt_btn = page.get_by_role("button", name="采纳此修订").first
            if adopt_btn.is_visible():
                smooth_click(page, adopt_btn, 1.2)
            smooth_click(page, page.locator("button:has-text('缺失条款提醒')").first, 2.0)
            adopt_miss = page.get_by_role("button", name="采纳补全至修订稿").first
            if adopt_miss.is_visible():
                smooth_click(page, adopt_miss, 1.2)
            all_btn = page.get_by_role("button", name="一键采纳全部建议")
            if all_btn.is_visible():
                smooth_click(page, all_btn, 0.8)
            smooth_scroll(page, 0, 10, 0.6)
            page.evaluate("window.__moveCursor(1420, 610)")
            wait_until(page, t0, d)

            # ---- Scene 4: 载入数据合作协议 + 四立场同文对比 + 切换乙方 ----
            t0 = time.perf_counter()
            d = durations[3] + PAD_SEC
            smooth_click(page, page.get_by_role("button", name="样例3 · 数据合作协议"), 1.0)
            smooth_click(page, page.get_by_role("button", name="四立场对比与历史"), 3.2)
            page.evaluate("window.__moveCursor(740, 380)")
            page.wait_for_timeout(1800)
            page.evaluate("window.__moveCursor(1160, 380)")
            page.wait_for_timeout(1800)
            switch_btns = page.get_by_role("button", name="切换至此立场查看详情")
            if switch_btns.count() >= 2:
                smooth_click(page, switch_btns.nth(1), 2.0)
            smooth_scroll(page, 420, 10, 0.55)
            wait_until(page, t0, d)

            # ---- Scene 5: 企业立场与规则配置中心 ----
            t0 = time.perf_counter()
            d = durations[4] + PAD_SEC
            smooth_scroll(page, 0, 8, 0.35)
            smooth_click(page, page.get_by_role("button", name="企业立场与规则配置"), 1.4)
            slider = page.locator("input[type='range']").first
            box = slider.bounding_box()
            if box:
                page.evaluate("([x,y]) => window.__moveCursor(x,y)", [box["x"] + box["width"] * 0.4, box["y"] + box["height"] / 2])
                page.wait_for_timeout(450)
            slider.fill("25")
            page.wait_for_timeout(800)
            smooth_click(page, page.get_by_role("button", name="新增企业自定义规则"), 0.7)
            page.locator("input[placeholder*='禁止承兑汇票']").fill("禁止商票与以物抵债")
            page.locator("input[placeholder*='商业承兑汇票']").fill("商业承兑汇票, 商票, 以物抵债")
            page.wait_for_timeout(1000)
            smooth_click(page, page.get_by_role("button", name="保存并启用规则"), 1.0)
            smooth_scroll(page, 620, 10, 0.6)
            wait_until(page, t0, d)

            # ---- Scene 6: 异常文档稳定性压测（OCR残缺 + 乱码拦截） ----
            t0 = time.perf_counter()
            d = durations[5] + PAD_SEC
            smooth_scroll(page, 0, 8, 0.35)
            smooth_click(page, page.get_by_role("button", name="脱敏样例与异常实验室"), 1.6)
            smooth_scroll(page, 480, 10, 0.55)
            page.wait_for_timeout(800)
            smooth_click(page, page.get_by_role("button", name="立即执行异常压测").first, 3.2)
            page.evaluate("window.__moveCursor(780, 320)")
            page.wait_for_timeout(1800)
            smooth_click(page, page.get_by_role("button", name="乱码拦截"), 2.8)
            page.evaluate("window.__moveCursor(680, 340)")
            wait_until(page, t0, d)

            # ---- Scene 7: 隐私架构与 AI 引擎设置 + 收尾全景 ----
            t0 = time.perf_counter()
            d = durations[6] + PAD_SEC
            smooth_click(page, page.get_by_role("button", name="样例1 · 采购合同"), 0.8)
            smooth_click(page, page.get_by_role("button", name="甲方 · 采购方"), 0.8)
            smooth_click(page, page.get_by_role("button", name="AI引擎设置"), 2.2)
            smooth_click(page, page.get_by_role("button", name="取消"), 0.9)
            page.evaluate("window.__moveCursor(960, 480)")
            wait_until(page, t0, d)

            total_rec = time.perf_counter() - rec_t0[0]
            try:
                cdp.send("Page.stopScreencast")
            except Exception:
                pass
            ctx.close()
            browser.close()

        print(f"CAPTURED_CDP_FRAMES: {len(frames)} over {total_rec:.2f}s", flush=True)
        # 生成 ffmpeg concat 帧列表（精准按真实时间间隔保帧）
        vlist = TMP / "video_frames.txt"
        lines = []
        for i, (ts, fp) in enumerate(frames):
            next_ts = frames[i + 1][0] if i + 1 < len(frames) else total_rec
            dur = max(0.02, next_ts - ts)
            lines.append(f"file '{fp.as_posix()}'")
            lines.append(f"duration {dur:.4f}")
        if frames:
            lines.append(f"file '{frames[-1][1].as_posix()}'")
        vlist.write_text("\n".join(lines) + "\n", encoding="utf-8")
        return vlist, total_rec
    finally:
        httpd.shutdown()


def merge_audio_video(vlist_path: Path, ass_path: Path):
    pad_wav = TMP / "silence_pad.wav"
    subprocess.run(
        [FFMPEG, "-y", "-f", "lavfi", "-i", "anullsrc=r=24000:cl=mono", "-t", str(PAD_SEC), str(pad_wav)],
        check=True,
        capture_output=True,
    )
    concat_list = TMP / "audio_list.txt"
    wavs = []
    for sc in SCENES:
        w = TMP / f"{sc['id']}.wav"
        subprocess.run(
            [FFMPEG, "-y", "-i", str(TMP / f"{sc['id']}_v2.mp3"), "-ar", "24000", "-ac", "1", str(w)],
            check=True,
            capture_output=True,
        )
        wavs.append(w)
        wavs.append(pad_wav)

    concat_list.write_text("\n".join(f"file '{w.as_posix()}'" for w in wavs), encoding="utf-8")
    merged_wav = TMP / "narration_full.wav"
    subprocess.run(
        [FFMPEG, "-y", "-f", "concat", "-safe", "0", "-i", str(concat_list), "-c", "copy", str(merged_wav)],
        check=True,
        capture_output=True,
    )

    total_audio = get_audio_duration(merged_wav)
    print(f"MERGED_AUDIO_DURATION: {total_audio:.2f}s", flush=True)

    ass_escaped = ass_path.as_posix().replace(":", r"\:")
    cmd = [
        FFMPEG,
        "-y",
        "-f",
        "concat",
        "-safe",
        "0",
        "-i",
        str(vlist_path),
        "-i",
        str(merged_wav),
        "-vf",
        f"fps=30,scale=1920:1080:flags=lanczos,ass='{ass_escaped}'",
        "-c:v",
        "libx264",
        "-preset",
        "medium",
        "-crf",
        "19",
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        "aac",
        "-b:a",
        "192k",
        "-movflags",
        "+faststart",
        "-shortest",
        str(OUT_MP4),
    ]
    res = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="ignore")
    if res.returncode != 0:
        print("FFMPEG_ERR:", res.stderr[-1500:])
        raise RuntimeError("ffmpeg compose failed")

    final_dur = get_audio_duration(OUT_MP4)
    size_mb = OUT_MP4.stat().st_size / (1024 * 1024)
    print(f"VIDEO_READY: {OUT_MP4} | duration={final_dur:.2f}s | size={size_mb:.2f} MB", flush=True)

    frames_dir = TMP / "verify_frames"
    frames_dir.mkdir(exist_ok=True)
    for idx, ts in enumerate([6, 36, 72, 104], start=1):
        if ts < final_dur:
            subprocess.run(
                [FFMPEG, "-y", "-ss", str(ts), "-i", str(OUT_MP4), "-frames:v", "1", str(frames_dir / f"frame_{idx}.png")],
                check=True,
                capture_output=True,
            )


def main():
    durations = asyncio.run(generate_all_tts())
    total_target = sum(durations) + len(durations) * PAD_SEC
    print(f"TOTAL_SPEECH_DURATION: {total_target:.2f}s", flush=True)
    ass_path = TMP / "subtitles.ass"
    write_ass_subtitles(durations, ass_path)
    vlist_path, _ = record_cdp_frames(durations)
    merge_audio_video(vlist_path, ass_path)


if __name__ == "__main__":
    main()
