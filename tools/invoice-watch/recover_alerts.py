"""Reconcile the configured business account. No payment allocation or outbound notifications."""
import argparse
import datetime as dt
import hashlib
import json
import os
from pathlib import Path
import plistlib
import re
import sqlite3
import sys
import tempfile
from collections import Counter
from bank_alerts import KST, BODY, body, parse, in_order

HOME = Path.home()
ROOT = HOME / 'Library/Application Support/Village/invoice-watch/bank-alerts'
ORIGIN = 'mac_bank_alert_v1'


class Stop(Exception):
    pass


def config():
    plist = HOME / 'Library/LaunchAgents/com.village.invoice-watch.plist'
    path = Path(plistlib.loads(plist.read_bytes())['ProgramArguments'][2])
    finance = Path(json.loads(path.read_text())['VILLAGE_FINANCE_ENV'])
    env = {k:v.strip().strip('"\'') for k,v in re.findall(r'^([\w]+)\s*=\s*(.*?)$',finance.read_text(),re.M)}
    suffix = env['SLACK_DEPOSIT_ACCOUNT']
    if not re.fullmatch(r'\d{6}', suffix):
        raise Stop('계좌 설정 확인')
    return suffix, env['FINANCE_DATABASE_URL']


def phone(suffix, start, stop):
    result = {}
    key = '*' + suffix
    db = sqlite3.connect((HOME/'Library/Messages/chat.db').as_uri()+'?mode=ro', uri=True, timeout=4)
    try:
        db.execute('pragma query_only=on')
        for when,text,blob,handle in db.execute("""
            select m.date, m.text, m.attributedBody, h.id from message m join handle h on m.handle_id=h.rowid
            where m.is_from_me=0 and m.date>=? and (instr(m.text,?)>0 or
            instr(m.attributedBody,cast(? as blob))>0) order by m.date,m.rowid""",
            (int(start.timestamp()-86400-978307200)*10**9,key,key)):
            at = dt.datetime.fromtimestamp(when/1e9+978307200,KST)
            raw = body(text,blob).strip()
            item = parse(raw,suffix,at)
            if not item or not BODY.fullmatch(raw) or not handle or not item.delta:
                raise Stop('문자 형식 또는 발신처 확인')
            if start.strftime('%Y%m%d') <= item.minute <= stop:
                result.setdefault(item,(raw,at,handle))
    finally:
        db.close()
    if not result:
        raise Stop('동기화 문자 없음')
    return result


def server(db,suffix,start,stop):
    seen, ids, web = {}, set(), []
    args = ('*'+suffix,start-dt.timedelta(days=1))
    for raw,at,tid,status,payload,value in db.execute("""
        select s.raw_text,s.received_at,t.id,s.status,t.raw_data,t.amount
        from finance.sms_inbox s left join finance.transactions t on t.id=s.txn_id
        where position(%s in s.raw_text)>0 and s.received_at>=%s""",args):
        item = parse(raw,suffix,at.astimezone(KST))
        if not item:
            raise Stop('서버 문자 형식 확인')
        if not start.strftime('%Y%m%d')<=item.minute<=stop:
            continue
        if not tid or status!='parsed' or tid in ids or item in seen:
            raise Stop('수신함 중복 또는 미연결')
        ids.add(tid)
        seen[item] = (tid,value)
        if json.loads(payload).get('origin') != ORIGIN:
            web.append(item.minute)
    if db.execute("""
        select 1 from finance.transactions t where position(%s in t.raw_data)>0
        and t.date >= %s and t.source_subtype='SMS속보' and not exists
        (select 1 from finance.sms_inbox s where s.txn_id=t.id) limit 1""",args).fetchone():
        raise Stop('수신함과 연결되지 않은 기존 거래')
    return seen,max(web,default=None)


def plan(local,seen,cutoff):
    # Anchor the trusted sender in multiple pre-existing, server-confirmed SMS.
    trusted = Counter(local[x][2] for x in seen.keys() & local.keys())
    if len(trusted)!=1 or max(trusted.values())<10 or any(row[2] not in trusted for row in local.values()):
        raise Stop('발신처 과거 대조 실패')
    items = in_order(list(dict.fromkeys([*local,*seen])))
    if len(set(x.key for x in items))!=len(items):
        raise Stop('동일 시각·금액·잔액 충돌')
    if any(a.end+b.delta!=b.end for a,b in zip(items,items[1:])):
        raise Stop('잔액 연속성 확인 필요')
    return [x for x in items if x not in seen and local[x][1]<=cutoff]


def record(suffix,item,entry):
    raw,at,_ = entry
    key = json.dumps([ORIGIN,suffix,*item.key,item.kind]).encode()
    payload = dict(sms=raw,sender=None,received_at=at.isoformat(),balance=item.end,
                   origin=ORIGIN,kind='bank_out' if item.delta<0 else 'bank_in',
                   bank_event=item.kind,withdrawal_reversal=item.kind=='출금취소')
    return dict(when=at.isoformat(),day=dt.datetime.strptime(item.minute,'%Y%m%d%H%M').date().isoformat(),
                payer=item.payer,amount=item.delta,raw=raw,meta=json.dumps(payload,ensure_ascii=False),
                fingerprint=hashlib.sha256(key).hexdigest())


def insert(db,records):
    # Link both inserts by stable fingerprint. A conflict aborts both writes.
    return db.execute("""
        with batch as (select * from jsonb_to_recordset(%s::jsonb)
          as e("when" timestamptz,day date,payer text,amount bigint,raw text,meta text,fingerprint text)),
        added as (insert into finance.transactions
          (date,source,source_subtype,amount,counterparty,raw_data,classification,
           classified_by,confidence,vat_deductible,tax_treatment,import_hash)
          select day,'bank','SMS속보',amount,payer,meta,'unclassified','rule',0.25,false,'review',fingerprint
          from batch returning id,import_hash)
        insert into finance.sms_inbox(raw_text,received_at,status,txn_id)
        select b.raw,b."when",'parsed',a.id from added a join batch b on b.fingerprint=a.import_hash
        returning txn_id""",(json.dumps(records,ensure_ascii=False),)).fetchall()


def sync(start,stop,write,expect,now):
    import psycopg
    suffix,url = config()
    local = phone(suffix,start,stop)
    cutoff = now - dt.timedelta(minutes=15)
    with psycopg.connect(url,prepare_threshold=None,connect_timeout=8) as db:
        db.execute("set transaction read only")
        before,web = server(db,suffix,start,stop)
        todo = plan(local,before,cutoff)
        if expect is not None and len(todo)!=expect:
            raise Stop('예상 복구 수량과 다름')
        db.commit()
        after = before
        if write and todo:
            if expect is None and len(todo)>100:
                raise Stop('대량 복구 검토 필요')
            db.execute("set local lock_timeout = '3s'")
            db.execute("set local statement_timeout = '15s'")
            db.execute("lock table finance.transactions,finance.sms_inbox in share row exclusive mode")
            current,_ = server(db,suffix,start,stop)
            if current!=before:
                raise Stop('동시 수집 감지 · 다음 주기 재조회')
            saved = insert(db,[record(suffix,x,local[x]) for x in todo])
            after,_ = server(db,suffix,start,stop)
            if (len(saved)!=len(todo) or len(after)!=len(before)+len(todo)
                or any(after.get(x)!=v for x,v in before.items())
                or {after[x][0] for x in todo}!={row[0] for row in saved}
                or any(after[x][1]!=x.delta for x in todo) or plan(local,after,cutoff)):
                raise Stop('복구 검증 실패')
            db.commit()
            db.execute("set transaction read only")
            readback,_ = server(db,suffix,start,stop)
            if any(readback.get(x)!=v for x,v in after.items()):
                raise Stop('저장 후 재조회 실패')
        latest = max(x.minute for x in local)
        return dict(ok=True,checked=now.isoformat(),phone=len(local),before=len(before),after=len(after),
                    pending=len(local.keys()-after.keys()),candidate=len(todo),added=len(after)-len(before),
                    kinds=dict(Counter(x.kind for x in todo)),lastPhone=latest,lastDirect=web,
                    lastServer=max(x.minute for x in after),directBehind=any(
                        x.minute>(web or '') and local[x][1]<=cutoff for x in local),
                    oldAmountDifferences=sum(x.delta!=v[1] for x,v in before.items()))


def main():
    os.umask(0o077)
    now = dt.datetime.now(KST)
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('--start',required=True,type=dt.date.fromisoformat)
    cli.add_argument('--through',default=now.strftime('%Y%m%d%H%M'))
    cli.add_argument('--expect',type=int)
    cli.add_argument('--restore',action='store_true')
    args = cli.parse_args()
    try:
        start = dt.datetime.combine(args.start,dt.time.min,KST)
        end = dt.datetime.strptime(args.through,'%Y%m%d%H%M').replace(tzinfo=KST)
        if not start<=end<=now:
            raise Stop('기간 확인')
        result = sync(start,args.through,args.restore,args.expect,now)
    except Exception as exc:
        result = dict(ok=False,checked=now.isoformat(),
                      error=str(exc) if isinstance(exc,Stop) else type(exc).__module__+'.'+type(exc).__name__,
                      code=getattr(exc,'sqlite_errorname',None) or getattr(exc,'sqlstate',None))
    if args.restore:
        ROOT.mkdir(exist_ok=True,parents=True,mode=0o700)
        with tempfile.NamedTemporaryFile(mode='w',dir=ROOT,delete=False) as tmp:
            json.dump(result,tmp,ensure_ascii=False)
        os.replace(tmp.name,ROOT/'sync-health.json')
    print(json.dumps(result,ensure_ascii=False))
    return int(not result['ok'])


if __name__=='__main__':
    sys.exit(main())
