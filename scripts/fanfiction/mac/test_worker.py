import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch
from browser import Browser
import worker


class WorkerTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        (self.root / 'device').write_text('test')
        root = patch.object(worker, 'ROOT', self.root)
        root.start()
        self.addCleanup(root.stop)

    def test_idle_avoids_docker_and_keychain(self):
        with patch('worker.api', return_value={'state': 'idle'}), patch('worker.session') as session, patch('browser.docker') as call:
            worker.batch(Browser(self.root))
            call.assert_not_called()
            session.assert_not_called()

    def test_paused(self):
        (self.root / 'paused').touch()
        with patch('worker.api') as api:
            worker.batch(Browser(self.root))
            api.assert_not_called()

    def test_batch_and_shutdown(self):
        for exception in (None, SystemExit):
            browser = Mock()
            states = [{'state': 'pending'}, {'state': 'claimed', 'lease': '1'}, {'state': 'pending'},
                      {'state': 'claimed', 'lease': '2'}, {'state': 'idle'}]
            with patch('worker.api', side_effect=states), patch('worker.session'), patch('worker.download', side_effect=exception) as download:
                if exception:
                    with self.assertRaises(exception):
                        worker.batch(browser)
                else:
                    worker.batch(browser)
                    self.assertEqual(download.call_count, 2)
                browser.start.assert_called_once()
                self.assertEqual(browser.cleanup.call_count, 2)

    def test_desktop_ownership(self):
        for owner, other, stop in [('', '', False), ('other', '', False), ('ours', 'id', False), ('ours', '', True)]:
            browser = Browser(self.root)
            browser.marker.write_text(owner)
            with patch('browser.status', return_value={'Status': 'running', 'SessionID': 'ours'}), patch('browser.stop_owned') as clean, patch('browser.docker', return_value=other) as call:
                browser.cleanup()
                clean.assert_called_once_with(browser.label)
                self.assertEqual(any(c.args[:2] == ('desktop', 'stop') for c in call.call_args_list), stop)

    def test_only_chapter_body_leaves_device(self):
        task = {'kind': 'chapter', 'work': '17', 'path': '/read/17-book/chapter/1/'}
        browser = Mock()
        result = dict(status=200, url=worker.SITE+task['path'],
                      response='<a href="/logout/">User</a><nav>Private</nav><div id="chp_raw">Story<script>secret</script></div>')
        browser.call.return_value = {'solution': result}
        self.assertEqual(worker.fetch(browser, task, [{'value': 'secret'}]), '<div id="chp_raw">Story</div>')
        result['response'] = '<div id="chp_raw">Partial</div>'
        with self.assertRaises(worker.SignInRequired):
            worker.fetch(browser, task, [{'value': 'secret'}])
        with self.assertRaises(ValueError):
            worker.fetch(browser, dict(task, path='/login/'), [])


if __name__ == '__main__':
    unittest.main()
