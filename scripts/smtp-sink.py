#!/usr/bin/env python3
# SMTP-sink для дрилла доставки почты: слушает :1025, складывает сообщения в файл-журнал.
# Только для локальной проверки SMTP-пути воркера Conditera (без внешних провайдеров).
import asyncio, sys
from pathlib import Path
from aiosmtpd.controller import Controller

SINK_LOG = Path('/tmp/smtp-sink.txt')

class Handler:
    async def handle_DATA(self, server, session, envelope):
        with SINK_LOG.open('a') as f:
            f.write(f"=== MAIL FROM {envelope.mail_from} TO {envelope.rcpt_tos} ===\n")
            f.write(envelope.content.decode('utf-8', 'replace') + "\n")
        print(f"received from {envelope.mail_from} -> {envelope.rcpt_tos}", flush=True)
        return '250 OK'

if __name__ == '__main__':
    SINK_LOG.write_text('')
    c = Controller(Handler(), hostname='127.0.0.1', port=1025)
    c.start()
    print('sink ready on 127.0.0.1:1025', flush=True)
    try:
        import time
        while True:
            time.sleep(3600)
    except KeyboardInterrupt:
        c.stop()
