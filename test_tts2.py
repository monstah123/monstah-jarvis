import httpx

try:
    r = httpx.post(
        'http://127.0.0.1:8000/v1/speech/synthesize',
        json={'text': 'Testing voice selection', 'voice_id': 'af_heart'},
        timeout=60
    )
    print(f'synthesize: {r.status_code} {r.headers.get("content-type")} len={len(r.content)}')
except Exception as e:
    print(f'synthesize: ERR {type(e).__name__} {e}')