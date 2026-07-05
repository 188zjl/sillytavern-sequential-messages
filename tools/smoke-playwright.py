import json
import os
from playwright.sync_api import sync_playwright


ST_URL = os.environ.get("ST_URL", "http://127.0.0.1:8000")


def main() -> None:
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        page = browser.new_page(viewport={"width": 1440, "height": 1000})
        page.goto(ST_URL, wait_until="networkidle", timeout=60000)
        page.wait_for_selector("#mq_open_button", timeout=30000)

        page.evaluate("() => localStorage.removeItem('st_sequential_messages_cards_v2')")
        page.reload(wait_until="networkidle")
        page.wait_for_selector("#mq_open_button", timeout=30000)
        page.click("#mq_open_button")
        page.wait_for_selector("#mq_panel:not(.displayNone)", timeout=5000)
        page.wait_for_selector("#mq_cards .mq_card_text", timeout=5000)

        initial = page.locator("#mq_cards .mq_card").count()
        first = page.locator("#mq_cards .mq_card_text").first
        first.click()
        first.fill("第二条：冒烟测试消息")
        page.keyboard.press("Enter")
        page.wait_for_timeout(500)
        after_enter = page.locator("#mq_cards .mq_card").count()

        second = page.locator("#mq_cards .mq_card_text").nth(1)
        second.fill("第三条：冒烟测试消息")
        page.locator("#mq_cards .mq_card").nth(1).locator(".mq_next").click()
        page.wait_for_timeout(300)
        after_button = page.locator("#mq_cards .mq_card").count()

        page.click("#mq_arm")
        page.wait_for_timeout(300)

        result = {
            "url": ST_URL,
            "initial": initial,
            "after_enter": after_enter,
            "after_button": after_button,
            "send_textarea_empty": page.locator("#send_textarea").input_value() == "",
            "listener": page.evaluate("() => window.st_sequential_messages_generation_listener === true"),
            "key_capture": page.evaluate("() => window.st_sequential_messages_key_capture === true"),
        }

        browser.close()

    assert result["after_enter"] > result["initial"], result
    assert result["after_button"] > result["after_enter"], result
    assert result["send_textarea_empty"] is True, result
    assert result["listener"] is True, result
    assert result["key_capture"] is True, result
    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()

