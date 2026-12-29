"""Interactive login and an optional catch-up in the user's sign-in window."""
from urllib.parse import urlsplit


class SignInWindow:
    def __init__(self, page):
        self.page = page

    def start(self):
        pass

    def cleanup(self):
        pass

    def reset(self):
        pass

    session = None

    def call(self, request):
        page = self.page
        url = request['url']
        if request['cmd'] == 'request.post':
            if urlsplit(page.url).netloc != 'www.scribblehub.com':
                raise RuntimeError('Unexpected page')
            result = page.evaluate("""async ([url, body]) => {
                const r = await fetch(url, {method: 'POST', credentials: 'same-origin',
                    headers: {'Content-Type':'application/x-www-form-urlencoded'}, body, redirect: 'error'});
                return {status:r.status, url:r.url, response:await r.text()};
            }""", [url, request['postData']])
            return {'solution': result}
        response = page.goto(url, wait_until='domcontentloaded', timeout=30000)
        if not response or response.status == 429:
            raise RuntimeError('Website unavailable')
        # Allow the person at the keyboard to complete any verification.
        page.locator('.fic_title, #chp_raw, .table_pro_overview').first.wait_for(state='attached', timeout=55000)
        return {'solution': {'status': 200, 'url': page.url, 'response': page.content()}}
