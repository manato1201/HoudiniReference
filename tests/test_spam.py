"""広告スパムの除外(collector/spam.py)と、収集の流れでの適用を検証する。ネットワーク不要(偽サーバー)。"""
import io
import json
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path

from collector.run import run
from collector.spam import drop_spam, phone_numbers, spam_reason

from .fakeserver import FakeServer

NOW = datetime(2026, 12, 1, 9, 0, tzinfo=timezone.utc)

# 2026-12-01 に SideFX フォーラムの全トピックのフィードへ入った広告(実例の 2 つの型)
SPAM = [
    ("BCA KCP Iskandar Muda Telp|wa: 0821-269-22311",
     "BCA KCP Iskandar Muda : Telp|wa: 0821-269-22311 Jl. Sultan Iskandar Muda No.Kav. 80/1-2, RT.2/RW.3, Kby. Lama Utara, "
     "Kec. Kebayoran Lama, Kota Jakarta Selatan, Daerah Khusus Ibukota Jakarta 12240"),
    ("BCA KCP Percetakan Negara TLP:WA 08218573839",
     "BCA KCP Percetakan Negara TLP:WA 08218573839 Jl. Percetakan Negara No.223 C, RT.3/RW.5, Rawasari, Kec. Cemp. Putih, "
     "Kota Jakarta Pusat, Daerah Khusus Ibukota Jakarta 10570"),
]

# 正規の投稿(過去に収集した実データから、数字・連絡先らしい語・リンクを含むものを選んだ)。1 件も落としてはいけない
LEGIT = [
    ("22.0.514: Fixed a bug in karma CPU where ha...",
     "Fixed a bug in karma CPU where having mismatched Motion Blur Style property on instancer vs prototype could lead to visual artifacts"),
    ("Pragmatic VEX: Volume 1 [4K] [H20]",
     "https://www.patreon.com/animatrix/posts/opencl-intrinsic-168438241 [www.patreon.com] I've been developing a custom OpenCL solver"),
    ("Houdini 21.0.440 crashes on startup (error 0x80070005)", "Build 21.0.440, driver 566.36, frames 1001-1240 at 1920x1080."),
    ("Render 2026-11-30 test", "Rendered frames 0001-0240, seed 1234567890123 in the VEX snippet."),
    ("How to set up a WA (wave attribute) in Vellum?", "The wa attribute drives the wave amplitude; tel attribute is the tension."),
    ("Tel Aviv studio is hiring Houdini FX artists", "Contact us via the careers page. Phone screening first, then a test."),
    ("Houdini 22 の新機能まとめ", "2026年11月30日に公開。バージョン 22.0.514 で確認した。"),
    ("Spaghetti Render Cycles Blender", "Patreon link for file https://www.patreon.com/rohandalvicreates/posts/blendder-render-175092606?"),
]


def rss_item(i, title, excerpt, source_id="sidefx-forum"):
    return {"id": f"id{i}", "kind": "rss", "source_id": source_id, "title": title, "excerpt": excerpt}


class SpamRuleTests(unittest.TestCase):
    def test_real_spam_samples_are_detected(self):
        for title, exc in SPAM:
            self.assertIsNotNone(spam_reason(title, exc), title)
            self.assertIsNotNone(spam_reason(title, ""), title)  # 題名だけでも当たる

    def test_legit_posts_are_kept(self):
        for title, exc in LEGIT:
            self.assertIsNone(spam_reason(title, exc), title)
        kept, dropped = drop_spam([rss_item(n, t, e) for n, (t, e) in enumerate(LEGIT)])
        self.assertEqual(dropped, [])
        self.assertEqual(len(kept), len(LEGIT))

    def test_phone_numbers_ignores_versions_dates_ids(self):
        self.assertEqual(phone_numbers("0821-269-22311 and +62 821 2692 2311"), ["082126922311", "6282126922311"])
        self.assertEqual(phone_numbers("22.0.514 2026-11-30 posts/168438241 0x80070005 0.000123456789"), [])

    def test_whatsapp_link(self):
        self.assertEqual(spam_reason("Promo", "chat https://wa.me/6282126922311 now"), "R3 whatsapp link")

    def test_repeated_number_across_items(self):
        # 連絡先の見出しも題名の番号も無いが、同じ番号を本文に繰り返す連投(R4)
        items = [rss_item(1, "BCA KCP Tebet", "Hubungi 0821 269 22311 Jakarta"),
                 rss_item(2, "BCA KCP Santa", "Hubungi 0821 269 22311 Jakarta"),
                 rss_item(3, "Vellum question", "frames 1001-1240")]
        kept, dropped = drop_spam(items)
        self.assertEqual([i["id"] for i in kept], ["id3"])
        self.assertEqual(len(dropped), 2)
        kept, dropped = drop_spam(items[:1] + items[2:])  # 1 件だけなら R4 は当てない
        self.assertEqual(dropped, [])

    def test_only_rss_items_are_filtered(self):
        yt = {"id": "yt:x", "kind": "youtube", "title": "Promo Telp|wa: 0821-269-22311", "excerpt": ""}
        kept, dropped = drop_spam([yt])
        self.assertEqual(kept, [yt])


FEED = """<rss version="2.0"><channel><title>t</title>
<item><title>BCA KCP Tebet Telp|wa: 0821-269-22311</title><link>{base}/topic/105281/</link>
<description>BCA KCP Tebet : Telp|wa: 0821-269-22311 Jl. Dr. Saharjo, Kota Jakarta Selatan</description><pubDate>Tue, 01 Dec 2026 08:42:50 +0000</pubDate></item>
<item><title>Instancing on LOP Points?</title><link>{base}/topic/104804/</link>
<description>Hey all, I have a light that I want to instance on specific points.</description><pubDate>Tue, 01 Dec 2026 08:00:00 +0000</pubDate></item>
</channel></rss>"""


class RunSpamTests(unittest.TestCase):
    def test_new_and_stored_spam_removed_legit_kept(self):
        with FakeServer() as s:
            d = Path(tempfile.mkdtemp())
            (d / "sources.json").write_text(json.dumps({"sources": [
                {"id": "sidefx-forum", "name": "Forum", "url": s.base + "/topics.xml", "tab": "tips"}]}))
            (d / "sources.youtube.json").write_text(json.dumps({"channels": []}))
            (d / "sources.x.json").write_text(json.dumps({"enabled": False}))
            s.routes["/topics.xml"] = (200, FEED.format(base=s.base), {})
            old_spam = {"id": "oldspam", "tab": "tips", "kind": "rss", "source_id": "sidefx-forum", "source": "Forum",
                        "title": SPAM[1][0], "url": "https://www.sidefx.com/forum/topic/105274/", "published": "2026-12-01T08:37:25Z",
                        "excerpt": SPAM[1][1], "tags": [], "first_seen": "2026-12-01T08:37:25Z"}
            (d / "items.json").write_text(json.dumps({"schema_version": 1, "sources": [], "items": [old_spam]}))
            out = io.StringIO()
            code = run(d, d / "site", env={}, now=NOW, allow_local_http=True, host_delays={}, default_delay=0, out=out)
            self.assertEqual(code, 0)
            titles = [i["title"] for i in json.loads((d / "items.json").read_text(encoding="utf-8"))["items"]]
            self.assertEqual(titles, ["Instancing on LOP Points?"])
            self.assertEqual(json.loads(out.getvalue())["spam_dropped"], 2)  # 今回の 1 件 + 保存済みの 1 件
            site = json.loads((d / "site" / "items.json").read_text(encoding="utf-8"))
            self.assertEqual(len(site["items"]), 1)


if __name__ == "__main__":
    unittest.main()
