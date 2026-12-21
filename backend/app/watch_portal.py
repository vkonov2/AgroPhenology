"""Проверка TLS и страницы входа внутри отдельного контейнера."""

import hashlib
import http.client
import ssl
from pathlib import Path


def verify():
    # Имя сертификата внешнее. Сверяем локально сам сертификат из подключённого тома.
    chain = Path("/run/portal/cert.pem").read_text()
    end = "-----END CERTIFICATE-----"
    certificate = ssl.PEM_cert_to_DER_cert(chain.split(end, 1)[0] + end)
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
    context.check_hostname = False
    context.load_verify_locations(cafile="/run/portal/cert.pem")
    context.verify_flags |= ssl.VERIFY_X509_PARTIAL_CHAIN
    conn = http.client.HTTPSConnection("127.0.0.1", 8443, timeout=4, context=context)
    try:
        conn.connect()
        if (
            hashlib.sha256(conn.sock.getpeercert(binary_form=True)).digest()
            != hashlib.sha256(certificate).digest()
        ):
            raise ValueError("Сертификат изменился, перезапустите кабинет")
        conn.request("GET", "/")
        reply = conn.getresponse()
        if reply.status != 200 or b'action="/login"' not in reply.read():
            raise ValueError("Страница входа недоступна")
    finally:
        conn.close()
