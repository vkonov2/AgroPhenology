"""Приёмка запущенного демо. Python 3.10+, стандартная библиотека."""
from http.cookiejar import CookieJar
from urllib.request import build_opener, HTTPCookieProcessor, Request
from urllib.error import HTTPError
from uuid import uuid4, UUID
import sys
import json
from reference import expected, read

base = (sys.argv[1] if len(sys.argv)>1 else 'http://localhost:8080').rstrip('/')+'/api/v1'
def session():
    jar = CookieJar()
    http = build_opener(HTTPCookieProcessor(jar))
    def call(path, body=None, status=200):
        req = Request(base + path, data=None if body is None else json.dumps(body).encode(),
                      headers={'Content-Type':'application/json','Origin':base.split('/api/v1')[0]})
        try:
            response = http.open(req, timeout=10)
        except HTTPError as e:
            response = e
        with response:
            data = response.read()
            assert response.status == status, (path, status, response.status, data[:300])
            if status == 204:
                assert not data
                return
            result = json.loads(data)
            if status >= 400:
                assert result['error']['code'] and result['error']['message']
                UUID(result['error']['request_id'])
            return result
    return call

s = session()
assert s('/health') == {'status':'ok'}
crops = s('/crops')
assert {c['crop_id'] for c in crops} == {c['crop_id'] for c in read('fixtures/crops.json')}
assert {c['cell_id'] for c in s('/locations')} == {'mo_01','mo_02','mo_03'}
req = read('examples/forecast.request.json')
req['request_id'] = str(uuid4())
cal = s('/calendar?crop_id=potato&cell_id=mo_01&year=2027')
assert cal == read('fixtures/calendars.json')[0]
res = s('/forecast',req)
fid = res['forecast_id']
UUID(fid)
assert res == dict(read('examples/forecast.response.json'),forecast_id=fid)
assert s('/forecast',req) == res == s('/forecast/'+fid)
s('/forecast',dict(req,cell_id='mo_02'),409)
s('/forecast',dict(req,request_id=str(uuid4()),year=2028),422)
s('/forecast',dict(req,request_id=str(uuid4()),cell_id='unknown'),404)
assert s('/diseases/potato_blight')['symptoms']
advice = '/recommendations?forecast_id='+fid+'&week_start='
assert s(advice+'2027-07-12') == dict(read('examples/advice.response.json'),forecast_id=fid)
s(advice+'2027-07-26',status=422)
s(advice+'2027-07-13',status=422)
event = dict(event_id=str(uuid4()),name='week_open',crop_id='potato',forecast_id=fid)
for _ in range(2):
    s('/events',event,204)
    assert s('/interest',dict(forecast_id=fid,choice='interested')) == dict(saved=True,choice='interested')
assert s('/interest',dict(forecast_id=fid,choice='later'))['choice']=='later'
other = session()
other('/crops')
other('/forecast/'+fid,status=404)
other(advice+'2027-07-12',status=404)
other('/interest',dict(forecast_id=fid,choice='interested'),404)
for crop in crops:
    for loc in ('mo_01','mo_02','mo_03'):
        cid = crop['crop_id']
        value = s('/forecast',dict(req,request_id=str(uuid4()),cell_id=loc,crop_id=cid))
        assert value['mode']=='demo' and value['disease_id']==crop['disease_id']
        assert value['weeks'] == expected(cid,loc), (cid,loc)
        assert value['forecast_id'] != fid
print('OK • календарь, 18 рядов риска, изоляция визитов, профилактика, повтор запросов и ошибки')
