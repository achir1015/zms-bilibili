"""B 站登入資料（Cookie）加密保存。

* 掃 QR Code 或貼 Cookie 登入後，Cookie 以 Fernet（AES-128-CBC＋HMAC）加密存進資料庫，
  金鑰在這台電腦的資料夾 vault.key；資料庫備份檔外流也看不到 Cookie。
* 換電腦後金鑰不同 → 解不開，只要重新掃碼登入即可。
"""
import os

from cryptography.fernet import Fernet, InvalidToken

_fernet = None


def _key_file():
    from .settings import data_dir
    return os.path.join(data_dir(), "vault.key")


def fernet():
    global _fernet
    if _fernet is None:
        p = _key_file()
        if not os.path.isfile(p):
            with open(p, "wb") as f:
                f.write(Fernet.generate_key())
        with open(p, "rb") as f:
            _fernet = Fernet(f.read().strip())
    return _fernet


def enc(text):
    return fernet().encrypt((text or "").encode("utf-8")).decode("ascii")


def dec(token):
    try:
        return fernet().decrypt((token or "").encode("ascii")).decode("utf-8")
    except (InvalidToken, ValueError):
        return None
