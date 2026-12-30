"""Read-only reconciliation of one configured Woori account. Never post a payment or an invoice."""
import argparse
from collections import Counter
from dataclasses import dataclass
import datetime as dt
import itertools
import json
import os
from pathlib import Path
import plistlib
import re
import sqlite3
import sys
import tempfile

KST = dt.timezone(dt.timedelta(hours=9))
BODY = re.compile(r'\[Web발신\]\s*우리\s*\d\d/\d\d\s+\d\d:\d\d[\s\S]*?잔액\s*-?[\d,]+원')
FIELDS = re.compile(r'우리\s*(\d\d/\d\d\s+\d\d:\d\d)\s*\*(\d{6})\s*'
                    r'(입금|출금취소|출금)\s*([\d,]+)원\s*([\s\S]*?)\s*잔액\s*(-?[\d,]+)원')


@dataclass(frozen=True)
class Alert:
    minute: str
    kind: str
    delta: int
    end: int
    payer: str

    @property
    def key(self):
        return (self.minute, self.delta, self.end)


def body(text, blob):
    if text and FIELDS.search(text):
        return text
    found = BODY.search((blob or b'').decode('utf8', errors='ignore'))
    return found[0] if found else text or ''


def parse(text, suffix, received):
    p = FIELDS.search(text)
    if not p or p[2] != suffix:
        return None
    candidates = []
    for year in range(received.year - 1, received.year + 2):
        try:
            candidates.append(dt.datetime.strptime(f"{year}/{p[1]}",'%Y/%m/%d %H:%M').replace(tzinfo=KST))
        except ValueError:
            continue
    timestamp = min(candidates, key=lambda t: abs(t - received))
    amount = int(p[4].replace(',', ''))
    return Alert(timestamp.strftime('%Y%m%d%H%M'), p[3], -amount if p[3]=='출금' else amount,
                 int(p[6].replace(',', '')), p[5].strip())


def in_order(rows):
    # Within one minute the phone can receive alerts in reverse order.
    # Follow only a complete path through the actual before/after balances.
    def path(balance, rest):
        if not rest:
            return []
        for i, row in enumerate(rest):
            if row.end - row.delta == balance:
                tail = path(row.end, rest[:i] + rest[i+1:])
                if tail is not None:
                    return [row] + tail
    result = []
    for _, group in itertools.groupby(sorted(rows, key=lambda x:x.minute), key=lambda x:x.minute):
        same = list(group)
        ordered = path(result[-1].end, same) if result and 1 < len(same) <= 9 else None
        result.extend(ordered or same)
    return result


def audit(local, cloud, bank, start, end):
    def within(minute):
        return start <= minute[:8] <= end
    prior = [x for x in local + cloud if x.minute[:8] < start]
    local = [x for x in local if within(x.minute)]
    cloud = [x for x in cloud if within(x.minute)]
    server = set(cloud)
    phone = set(local)
    # Keep the preceding entry to check continuity at the start of the window.
    context = in_order(list(dict.fromkeys(prior + local + cloud)))
    ordered = [x for x in context if within(x.minute)]
    deposits = [x for x in ordered if x.kind == '입금']
    receipts = Counter(x for x in bank if within(x[0]))
    matched = 0
    missing = []
    for x in ordered:
        if x.delta > 0 and receipts[x.key]:
            receipts[x.key] -= 1
            matched += 1
        elif x.kind == '입금' and (not bank or x.minute >= min(bank)[0]):
            missing.append(x.minute)
    return dict(start=start, end=end, events=len(ordered), deposits=len(deposits),
                withdrawals=sum(x.kind=='출금' for x in ordered),
                reversals=sum(x.kind=='출금취소' for x in ordered),
                local=len(phone), server=len(server), localOnly=len(phone-server),
                depositLocalOnly=sum(x.kind=='입금' for x in phone-server),
                serverOnly=len(server-phone), localDuplicates=len(local)-len(phone),
                serverDuplicates=len(cloud)-len(server),
                bankMatched=matched, incomingWithoutReceipt=missing,
                receiptCoverageStart=min(bank)[0] if bank else None,
                beforeReceiptCoverage=sum(1 for x in deposits if bank and x.minute < min(bank)[0]),
                receiptWithoutAlert=sorted(k[0] for k in receipts.elements()),
                breaks=[[a.minute,b.minute] for a,b in zip(context,context[1:])
                        if within(b.minute) and a.end+b.delta!=b.end])


def sources(suffix, url, since, until):
    import psycopg
    if not re.fullmatch(r'\d{6}', suffix):
        raise ValueError("account scope")
    key = '*' + suffix
    local, server, bank = [], [], []
    invalid = Counter()
    epoch = int((since-dt.timedelta(days=1)).timestamp()-978307200)*10**9
    cutoff = int((until+dt.timedelta(days=1)).timestamp()-978307200)*10**9
    path = Path.home()/'Library/Messages/chat.db'
    db = sqlite3.connect(path.as_uri()+'?mode=ro', uri=True, timeout=4)
    try:
        for date, text, blob in db.execute(
                """SELECT date,text,attributedBody FROM message WHERE is_from_me=0 AND date>=? AND date<?
                AND (instr(text,?)>0 OR instr(attributedBody,cast(? as blob))>0) ORDER BY date,rowid""",
                (epoch,cutoff,key,key)):
            row = parse(body(text,blob), suffix, dt.datetime.fromtimestamp(date/1e9+978307200,KST))
            if row:
                local.append(row)
            else:
                invalid['phone'] += 1
    finally:
        db.close()
    with psycopg.connect(url,connect_timeout=8,options='-c default_transaction_read_only=on') as db:
        db.execute("set transaction read only")
        db.execute("set local statement_timeout='20s'")
        for text, time, amount in db.execute(
                """select s.raw_text, coalesce(s.received_at,s.created_at), t.amount
                from finance.sms_inbox s left join finance.transactions t on t.id=s.txn_id
                where coalesce(s.received_at,s.created_at)>=%s and coalesce(s.received_at,s.created_at)<%s
                and position(%s in s.raw_text)>0 order by s.id""",
                (since-dt.timedelta(days=1),until+dt.timedelta(days=1),key)):
            row = parse(text,suffix,time.astimezone(KST))
            if row:
                server.append(row)
                if since.strftime('%Y%m%d')<=row.minute[:8]<until.strftime('%Y%m%d') and amount != row.delta:
                    invalid['directionOrAmount'] += 1
            else:
                invalid['server'] += 1
        for time, amount, balance in db.execute(
                """select raw->>'trdt',raw->>'accIn',raw->>'balance'
                from village.payment_receipts where source='bank' and status='active'
                order by occurred_at"""):
            if not time or not amount or not balance:
                invalid['receipt'] += 1
            else:
                bank.append((time[:12],int(amount),int(balance)))
    return local, server, bank, dict(invalid)


def private_copy(folder, rows, result, checked):
    # Rebuild the requested window, not a second payments ledger. Never copy the
    # SMS text, account identifier, full balance or any API configuration.
    folder.mkdir(parents=True,exist_ok=True,mode=0o700)
    events=[dict(minute=x.minute,kind=x.kind,delta=x.delta,
                 payer=x.payer if x.kind=='입금' else None)
            for x in in_order(list(dict.fromkeys(rows)))
            if result['start']<=x.minute[:8]<=result['end']]
    if not events or len(events)!=result['events']:
        raise ValueError("empty or inconsistent alert window")
    target=folder/(result['start']+'-'+result['end']+'.json')
    data=dict(checked=checked,summary=result,events=events)
    if target.exists() and len(json.loads(target.read_text())['events'])>len(events):
        raise ValueError("would lose previously collected events")
    with tempfile.NamedTemporaryFile(mode='w',encoding='utf8',dir=folder,delete=False) as tmp:
        json.dump(data,tmp,ensure_ascii=False)
    os.replace(tmp.name,target)
    if json.loads(target.read_text())!=data:
        raise ValueError("readback mismatch")


def main():
    now = dt.datetime.now(KST)
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('--start',default=(now.date()-dt.timedelta(days=14)).isoformat())
    cli.add_argument('--end',default=now.date().isoformat())
    cli.add_argument('--save', action='store_true',help='Keep a private audit copy only')
    args = cli.parse_args()
    start,end = dt.date.fromisoformat(args.start), dt.date.fromisoformat(args.end)
    if start > end or end > now.date():
        raise ValueError("date range")
    agent = Path.home()/'Library/LaunchAgents/com.village.invoice-watch.plist'
    config = Path(plistlib.loads(agent.read_bytes())['ProgramArguments'][2])
    finance = Path(json.loads(config.read_text())['VILLAGE_FINANCE_ENV'])
    env = {k:v.strip().strip('"\'') for k,v in re.findall(r'^([\w]+)\s*=\s*(.*?)$',finance.read_text(),re.M)}
    since = dt.datetime.combine(start,dt.time.min,KST)
    until = dt.datetime.combine(end+dt.timedelta(days=1),dt.time.min,KST)
    local,cloud,bank,invalid = sources(env['SLACK_DEPOSIT_ACCOUNT'],env['FINANCE_DATABASE_URL'],since,until)
    result = audit(local,cloud,bank,start.strftime('%Y%m%d'),end.strftime('%Y%m%d'))
    def last(minutes):
        return max((m for m in minutes if result['start']<=m[:8]<=result['end']),default=None)
    result.update(lastPhone=last(x.minute for x in local), lastServer=last(x.minute for x in cloud),
                  lastBank=last(x[0] for x in bank), anomalies=invalid)
    if args.save:
        folder=Path.home()/'Library/Application Support/Village/invoice-watch/bank-alerts'
        private_copy(folder,local+cloud,result,now.isoformat())
    print(json.dumps(result,ensure_ascii=False))


if __name__=='__main__':
    try:
        main()
    except Exception as error:
        # Do not print DSNs, message content, account numbers or customer names on failure.
        print("은행 알림 대조 불가 · "+type(error).__name__,file=sys.stderr)
        sys.exit(1)
