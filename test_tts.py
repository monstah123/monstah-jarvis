import httpx

try:
    r = httpx.post(
        'http://127.0.0.1:8000/v1/speech/synthesize',
        json={'text': 'Hello world', 'voice_id': 'bm_george'},
        timeout=60
    )
    print(f'synthesize: {r.status_code}')
    print(f'Content-Type: {r.headers.get("content-type")}')
    print(f'Body length: {len(r.content)}')
except Exception as e:
    print(f'synthesize: ERR {type(e).__name__} {e}')