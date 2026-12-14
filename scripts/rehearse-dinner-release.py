"""Rehearse #56 -> release -> #56 on synthetic SQLite files only."""
import os, sqlite3, subprocess, sys, tempfile
from contextlib import closing
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OLD = "bf673ec19bbc3bcdeffc8c0dfc9db64993f90fbc"
SEED = """
db.create_or_get_user(81,db_path=path)
db.save_pilot_user(81,{'schema_version':1,'expected_revision':0,'profile':{'settings':{'confirmed18Plus':True,'approach':'keto','restrictions':['exclude_eggs']}},'state':{'menu':{'catalog_id':'released-catalog-202611-v1','days':[{'slots':{'lunch':'k3'}}]}, 'checked_steps':{'k3:step:0':True}}},db_path=path)
db.save_pilot_shopping(81,{'expected_revision':0,'items':[{'id':'own-item','name':'Test','amountLabel':'300 g','checkedInStore':True,'alreadyHave':False}]},db_path=path)
with db.get_db_connection(path) as c:
    c.execute('insert into progress_profiles(user_id,age,height_cm,revision) values(81,35,165,2)')
    c.execute("insert into progress_entries(user_id,date,weight,waist) values(81,'2026-11-20',70,80)")
"""
VERIFY = """
assert db.get_pilot_user(81,db_path=path)['state']['menu']['days'][0]['slots']['lunch']=='k3'
assert db.get_pilot_shopping(81,db_path=path)['items'][0]['name']=='Test'
with db.get_db_connection(path) as c:
    assert c.execute('select waist from progress_entries where user_id=81').fetchone()[0]==80
    assert c.execute('pragma integrity_check').fetchone()[0]=='ok'
    assert not list(c.execute('pragma foreign_key_check'))
"""

def run(source, file, task):
    program = """import sys, pathlib
from bot import app_db as db
path=pathlib.Path(sys.argv[1])
db.init_db(path,force=True)
""" + task
    env = dict(os.environ, PYTHONPATH=str(source), KETO_LOAD_DOTENV="0", APP_STAGE="test",
               KETO_TEST_ROOT=str(file.parent), KETO_DB_PATH=str(file), PAYMENTS_ENABLED="0")
    subprocess.run([sys.executable, "-B", "-c", program, str(file)], check=True, cwd=source, env=env)

def tables(file):
    with closing(sqlite3.connect(file)) as c:
        return {name: list(c.execute('select * from "' + name.replace('"','""') + '"'))
                for name, in c.execute("select name from sqlite_master where type='table' and name not like 'sqlite_%'")}

def rehearse():
    with tempfile.TemporaryDirectory(prefix='kb-synthetic-') as tmp:
        base = Path(tmp)
        old = base / 'baseline'
        (old/'bot').mkdir(parents=True)
        paths = subprocess.check_output(['git','ls-tree','-r','--name-only',OLD,'bot'],cwd=ROOT,text=True)
        for path in paths.splitlines():
            if path.endswith('.py') and path.startswith("bot/") and ".." not in Path(path).parts:
                (old/path).parent.mkdir(parents=True,exist_ok=True)
                (old/path).write_bytes(subprocess.check_output(['git','show',OLD+':'+path],cwd=ROOT))
        (old/'dist').mkdir()
        (old/'dist/released-catalog.json').write_bytes(subprocess.check_output(
            ['git','show',OLD+':catalogs/archive/released-catalog-202611-v1.json'],cwd=ROOT))
        db = base / 'synthetic.db'
        copy = base / 'rollback.db'
        run(old,db,SEED+VERIFY)
        before = tables(db)
        with closing(sqlite3.connect(db)) as src, closing(sqlite3.connect(copy)) as dest:
            src.backup(dest)
        for _ in range(2):
            run(ROOT,db,VERIFY)
            after = tables(db)
            assert set(after)-set(before)=={'product_events'}
            assert all(after[k]==v for k,v in before.items()),[k for k in before if after[k]!=before[k]]
        run(old,db,VERIFY)
        run(old,copy,VERIFY)
        assert tables(copy)==before
        print('PASS: synthetic #56, upgrade twice, old reader, restored backup;',len(before),'unchanged tables')

if __name__=='__main__':
    rehearse()
