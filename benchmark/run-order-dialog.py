"""Run against the bundled, in-memory checkout only. Requires Playwright and Chromium."""
import json
import shutil
from pathlib import Path
from playwright.sync_api import expect, sync_playwright

folder = Path(__file__).parent
steps = []
with sync_playwright() as playwright:
    browser = playwright.chromium.launch(executable_path=shutil.which("chromium"))
    page = browser.new_page(offline=True)
    page.set_default_timeout(3000)
    page.set_content((folder / "order-dialog.html").read_text())
    choose = page.get_by_role("button", name="Choose edition")
    choose.focus()
    choose.press("Enter")
    dialog = page.get_by_role("dialog", name="Configure notebook")
    expect(dialog).to_be_visible()
    expect(dialog.get_by_label("Edition")).to_be_focused()
    page.keyboard.press("Escape")
    expect(dialog).to_be_hidden()
    expect(choose).to_be_focused()
    steps.append("Opened the named modal by keyboard and restored focus on dismissal.")
    choose.press("Enter")
    add = dialog.get_by_role("button", name="Add to cart")
    add.click()
    expect(dialog.get_by_role("alert")).to_have_text("Choose an edition first")
    expect(page.get_by_role("heading", name="Cart")).to_be_hidden()
    steps.append("An incomplete selection produced an error and left the cart unopened.")
    dialog.get_by_label("Edition").select_option(label="Hardcover")
    add.click()
    expect(dialog).to_be_hidden()
    expect(page.get_by_text("Hardcover · USD 24", exact=True)).to_be_visible()
    steps.append("Recovered by selecting Hardcover and verified the edition and price in the cart.")
    page.get_by_role("button", name="Review order").click()
    expect(page.get_by_text("Hardcover · 1 item · USD 24", exact=True)).to_be_visible()
    steps.append("Reached order review and verified quantity, edition and total.")
    confirm = page.get_by_role("button", name="Place demo order")
    confirm.click()
    expect(page.get_by_role("status")).to_have_text("Demo order confirmed")
    expect(confirm).to_be_disabled()
    steps.append("Confirmed the simulated order and observed the submit button become disabled.")
    browser.close()
print(json.dumps({"fixture": "order-dialog", "version": 1, "steps": steps}, indent=2))
