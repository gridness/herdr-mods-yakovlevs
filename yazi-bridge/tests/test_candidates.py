import json
import shutil
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
MOD = ROOT / 'mods/yazi-bridge'


@unittest.skipUnless(shutil.which('node'), 'node is required to load the mod module')
class CandidatesTests(unittest.TestCase):
    def groups(self, text):
        script = ('const {candidates} = await import(process.argv[1]);'
                  'console.log(JSON.stringify(candidates(process.argv[2])));')
        result = subprocess.run(['node', '--input-type=module', '-e', script, str(MOD / 'candidates.js'), text],
                                text=True, capture_output=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        return json.loads(result.stdout)

    def assertFinds(self, text, path):
        self.assertIn(path, [c for group in self.groups(text) for c in group])

    def test_names_with_spaces_and_cyrillic(self):
        self.assertFinds('  Абсолютный: /private/tmp/r/итоговый отчёт по проверке.md',
                         '/private/tmp/r/итоговый отчёт по проверке.md')
        self.assertFinds('Результат: локальный файл.txt', 'локальный файл.txt')

    def test_prose_and_editor_decorations(self):
        self.assertFinds('готово: `src/main.rs:12:3`, смотри', 'src/main.rs')
        self.assertFinds('файл «отчёт.pdf» лежит', 'отчёт.pdf')
        self.assertFinds('**docs/план.md**', 'docs/план.md')
        self.assertFinds('ссылка file:///tmp/a%20b.txt', '/tmp/a b.txt')

    def test_newest_mention_comes_first(self):
        self.assertEqual(self.groups('старый a/first.md\nновый b/second.md')[0][0], 'b/second.md')

    def test_wrapped_path(self):
        self.assertFinds('/very/long/path/that/wra\nps/here.md', '/very/long/path/that/wraps/here.md')


if __name__ == '__main__':
    unittest.main()
