"""広告スパムの除外(Web の項目だけ)。

SideFX フォーラムの全トピックのフィードには、銀行支店名+電話番号の広告
(例「BCA KCP Tebet Telp|wa: 0821-269-22311」、本文はインドネシアの住所)が投稿されることがある。
正規の Houdini の投稿を落とさないよう、「連絡先の電話番号」そのものを手がかりにする:

  R1 連絡先の見出し(Telp / TLP / WA / WhatsApp / Hotline など)の直後に電話番号がある(題名・抜粋)
  R2 題名に電話番号がある
  R3 WhatsApp へのリンク(wa.me / api.whatsapp.com / chat.whatsapp.com)がある(題名・抜粋)
  R4 抜粋の同じ電話番号が複数の項目に繰り返し出る(同じ業者の連投)

電話番号とみなすのは「0 か + で始まり、数字が 10〜15 桁(区切りは空白とハイフンだけ)」のまとまり。
バージョン(22.0.514)・日付(2026-11-30)・URL 中の ID(patreon.com/posts/168438241)・16 進(0x80070005)は当たらない。
YouTube・GitHub・X は対象外(概要欄の宣伝は Houdini の正規の動画にもあるため)。
"""
from __future__ import annotations

import re

_LABEL = r"(?:telp|tlp|telepon|tel|phone|wa|whatsapp|hotline|hp)"
# 前後が英数字・ピリオド・スラッシュでない、0 / + 始まりの数字列(区切りは空白とハイフン)
_PHONE = r"(?<![\w./])(?:\+|0)\d(?:[ \-]?\d){8,16}(?![\w./])"
_PHONE_RE = re.compile(_PHONE)
_CONTACT_RE = re.compile(rf"\b{_LABEL}\b[\s|:/.,\-]*(?:\b{_LABEL}\b[\s|:/.,\-]*)?({_PHONE})", re.IGNORECASE)
_WA_LINK_RE = re.compile(r"\b(?:wa\.me|api\.whatsapp\.com|chat\.whatsapp\.com)/", re.IGNORECASE)

MIN_DIGITS, MAX_DIGITS = 10, 15
REPEAT_MIN = 2  # R4: 同じ番号がこの件数以上の項目に出たら連投とみなす


def _digits(text: str) -> str:
    return re.sub(r"\D", "", text)


def phone_numbers(text: str | None) -> list[str]:
    """文中の電話番号(数字だけにしたもの)。"""
    out = []
    for m in _PHONE_RE.finditer(text or ""):
        d = _digits(m.group(0))
        if MIN_DIGITS <= len(d) <= MAX_DIGITS:
            out.append(d)
    return out


def spam_reason(title: str | None, excerpt: str | None) -> str | None:
    """1 件だけで判定できる規則(R1〜R3)。当たれば規則名、当たらなければ None。"""
    title, excerpt = title or "", excerpt or ""
    for text in (title, excerpt):
        for m in _CONTACT_RE.finditer(text):
            if MIN_DIGITS <= len(_digits(m.group(1))) <= MAX_DIGITS:
                return "R1 contact+phone"
    if phone_numbers(title):
        return "R2 phone in title"
    if _WA_LINK_RE.search(title) or _WA_LINK_RE.search(excerpt):
        return "R3 whatsapp link"
    return None


def drop_spam(items: list[dict]) -> tuple[list[dict], list[dict]]:
    """(残す項目, 除いた項目)。対象は kind が rss の項目だけ。並び順は保つ。"""
    flagged: set[int] = set()
    by_number: dict[str, set[int]] = {}
    for it in items:
        if it.get("kind") != "rss":
            continue
        if spam_reason(it.get("title"), it.get("excerpt")):
            flagged.add(id(it))
            continue
        for num in set(phone_numbers(it.get("excerpt"))):
            by_number.setdefault(num, set()).add(id(it))
    for ids in by_number.values():
        if len(ids) >= REPEAT_MIN:  # R4
            flagged |= ids
    kept = [i for i in items if id(i) not in flagged]
    dropped = [i for i in items if id(i) in flagged]
    return kept, dropped
