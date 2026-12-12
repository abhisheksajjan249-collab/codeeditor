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
        await page.goto("http://localhost:5173/editor")
        try:
            await page.wait_for_load_state("domcontentloaded", timeout=5000)
        except Exception:
            pass

        if "/login" in page.url:
            raise AssertionError("Test blocked: unauthenticated redirect to /login prevented opening /editor for DOCX import test.")

        await expect(page).to_have_url(re.compile("/editor"), timeout=15000)

        upload_btn = page.get_by_role("button", name=re.compile(r"\bUpload\b", re.I)).first
        await expect(upload_btn).to_be_visible(timeout=15000)
        file_input = page.locator('input[type="file"][accept*=".docx"]').first
        assert await file_input.count() >= 1, "Expected hidden DOCX file upload input in editor header"

    finally:
        if context:
            await context.close()
        if browser:
            await browser.close()
        if pw:
            await pw.stop()

asyncio.run(run_test())
    