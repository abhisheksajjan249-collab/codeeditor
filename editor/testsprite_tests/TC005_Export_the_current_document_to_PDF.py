import asyncio
import re
from playwright import async_api
from playwright.async_api import expect

async def run_test():
    pw = None
    browser = None
    context = None

    try:
        # Start a Playwright session in asynchronous mode
        pw = await async_api.async_playwright().start()

        # Launch a Chromium browser in headless mode with custom arguments
        browser = await pw.chromium.launch(
            headless=True,
            args=[
                "--window-size=1280,720",
                "--disable-dev-shm-usage",
                "--ipc=host",
                "--single-process"
            ],
        )

        # Create a new browser context (like an incognito window)
        context = await browser.new_context()
        # Wider default timeout to match the agent's DOM-stability budget;
        # auto-waiting Playwright APIs (expect, locator.wait_for) inherit this.
        context.set_default_timeout(15000)

        # Open a new page in the browser context
        page = await context.new_page()

        # Interact with the page elements to simulate user flow
        # -> navigate
        await page.goto("http://localhost:5173/")
        try:
            await page.wait_for_load_state("domcontentloaded", timeout=5000)
        except Exception:
            pass
        
        # Navigate directly to the editor (or fall back to login check if auth redirects)
        await page.goto("http://localhost:5173/editor")
        try:
            await page.wait_for_load_state("domcontentloaded", timeout=5000)
        except Exception:
            pass

        if "/login" in page.url:
            raise AssertionError("Test blocked: unauthenticated redirect to /login prevented opening /editor for PDF export test.")

        await expect(page).to_have_url(re.compile("/editor"), timeout=15000)

        # Wait for editor workspace and PDF export button
        pdf_btn = page.get_by_role("button", name=re.compile(r"\bPDF\b", re.I)).first
        await expect(pdf_btn).to_be_visible(timeout=15000)

        # Ensure live pages exist and verify headless PDF generation matches multi-page editor
        pages = page.locator("section[data-page-id]")
        page_count = await pages.count()
        assert page_count >= 1, f"Expected >= 1 editor page, found {page_count}"

        # Intercept window.print to verify #print-root preparation without blocking headless Chromium
        await page.evaluate("window.__origPrint = window.print; window.__printCalled = false; window.print = () => { window.__printCalled = true; };")
        await pdf_btn.click()
        await page.wait_for_function("() => window.__printCalled === true", timeout=10000)

        print_check = await page.evaluate("""() => {
            const root = document.getElementById('print-root');
            if (!root) return { ok: false, reason: 'missing #print-root' };
            const leakedUi = root.querySelectorAll('[data-editor-ui="true"], .resize-handle, .rotate-handle, .page-placeholder').length;
            const printPages = root.querySelectorAll('.print-page').length;
            const rules = root.querySelector('style[data-print-page-rules]')?.textContent || '';
            return { ok: true, leakedUi, printPages, hasPageRules: rules.includes('@page editor-page-') };
        }""")
        assert print_check["ok"], print_check.get("reason", "print-root check failed")
        assert print_check["leakedUi"] == 0, f"Found {print_check['leakedUi']} editor UI elements inside #print-root"
        assert print_check["printPages"] == page_count, f"Expected {page_count} print pages, got {print_check['printPages']}"
        assert print_check["hasPageRules"], "Expected per-page @page size rules in #print-root"

        pdf_bytes = await page.pdf(print_background=True, prefer_css_page_size=True)
        assert pdf_bytes.startswith(b"%PDF-"), "Generated PDF output must have valid %PDF- header"

    finally:
        if context:
            await context.close()
        if browser:
            await browser.close()
        if pw:
            await pw.stop()

asyncio.run(run_test())
    