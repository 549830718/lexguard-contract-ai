"""
使用 Playwright + Microsoft Edge 启动本地 dist/ 静态服务，执行全流程 UI 与文件上传验证并截屏留存视觉审计图
"""
import functools
import http.server
import socketserver
import threading
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(r"C:\Users\Administrator\.gemini\antigravity\scratch\lexguard-contract-ai")
DIST = ROOT / "dist"
SHOTS = Path(r"C:\Users\Administrator\.gemini\antigravity\brain\0da722bc-3791-4712-b66c-8ed2241aa4ec\scratch\ui_shots")
SHOTS.mkdir(parents=True, exist_ok=True)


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


def main():
    httpd, port = start_server()
    url = f"http://127.0.0.1:{port}/"
    console_errors = []
    page_errors = []

    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(
                executable_path=r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
                headless=True,
                args=["--disable-gpu", "--no-sandbox"],
            )
            ctx = browser.new_context(viewport={"width": 1440, "height": 900}, device_scale_factor=1.5)
            page = ctx.new_page()
            page.on("console", lambda msg: console_errors.append(msg.text) if msg.type == "error" else None)
            page.on("pageerror", lambda err: page_errors.append(str(err)))

            page.goto(url, wait_until="networkidle")
            page.wait_for_timeout(600)

            # 1. 首屏工作台截图
            page.screenshot(path=str(SHOTS / "01_workbench_top.png"), full_page=False)

            # 滚动展示左右分栏审阅区
            page.evaluate("window.scrollTo(0, 460)")
            page.wait_for_timeout(400)
            page.screenshot(path=str(SHOTS / "02_workbench_split.png"), full_page=False)

            # 2. 真实上传 Word (.docx) 脱敏合同测试
            page.evaluate("window.scrollTo(0, 0)")
            docx_path = str(ROOT / "deliverables" / "samples" / "样例2_年度IT算力服务器硬件及运维服务报价单_脱敏版.docx")
            page.locator("input[type='file']").first.set_input_files(docx_path)
            page.wait_for_timeout(800)
            body_text = page.locator("body").inner_text()
            assert "报价单" in body_text and "124 万元" in body_text, "DOCX 报价单解析或标的额提取未显示"
            page.screenshot(path=str(SHOTS / "03_docx_uploaded.png"), full_page=False)

            # 3. 上传伪装后缀假 DOCX 异常稳定性测试
            fake_docx = str(ROOT / "deliverables" / "edge_cases" / "异常2_伪装后缀的假DOCX文件.docx")
            page.locator("input[type='file']").first.set_input_files(fake_docx)
            page.wait_for_timeout(700)
            body_text_fake = page.locator("body").inner_text()
            assert "文件格式与后缀不匹配" in body_text_fake, "伪装 DOCX 安全降级告警未触发"
            page.screenshot(path=str(SHOTS / "04_abnormal_spoofed_docx.png"), full_page=False)

            # 切回样例3并打开企业立场与规则配置页
            page.get_by_role("button", name="脱敏样例与异常实验室").click()
            page.wait_for_timeout(400)
            page.screenshot(path=str(SHOTS / "05_sample_lab.png"), full_page=False)

            # 载入样例3（数据合作协议）并查看四立场对比
            page.get_by_role("button", name="一键载入审阅").nth(2).click()
            page.wait_for_timeout(400)
            page.get_by_role("button", name="四立场对比与历史").click()
            page.wait_for_timeout(500)
            page.screenshot(path=str(SHOTS / "06_benchmark_4stances.png"), full_page=False)

            # 打开规则配置页
            page.get_by_role("button", name="企业立场与规则配置").click()
            page.wait_for_timeout(500)
            page.screenshot(path=str(SHOTS / "07_rule_studio.png"), full_page=False)

            browser.close()

        print(f"UI_VERIFY_OK | console_errors={len(console_errors)} | page_errors={len(page_errors)}")
        if console_errors:
            print("CONSOLE_ERRORS:", console_errors)
        if page_errors:
            print("PAGE_ERRORS:", page_errors)
        assert len(console_errors) == 0 and len(page_errors) == 0, "发现控制台或页面报错"
    finally:
        httpd.shutdown()


if __name__ == "__main__":
    main()
