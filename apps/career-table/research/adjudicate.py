"""Explicit corrections, document why a discrepancy was resolved. Never drop unrelated flags."""
from logos import *
stage_refs=json.load(open('stage-sources.json',encoding='utf8'))
refs=json.load(open('supplement.json',encoding='utf8'))
def adjudicate(c,r):
 id=c['cardId'];o=obs[id];title=o.get('title','');path=r['route'];why=r['reasons'];notes=[];urls=[]
 r['notes']=notes;r['additional']=urls
 def settle(msg,*patterns,ref=None):
    notes.append(msg)
    if ref:urls.extend(refs[x] for x in ref.split())
    why[:]=[z for z in why if not any(v in z for v in patterns)]
 def insert(i,k,name,year):
    path.insert(i,dict(tmClub=k,club=name,type='reserve',loan=False,year=year))
 def repeat(i):
    # first team debuted before B-team assignment; first team again after that spell
    path.insert(i,dict(path[i+1]))
 for reason in why.copy():
    if reason.startswith('出场 · 此阶段未交叉证实 '):
       stage=reason.split('未交叉证实 ')[1];link=stage_refs.get(title.split(' (')[0]+'|'+stage)
       if link:
          settle(stage+' 有独立出场记录。',reason);urls.append(link)
 if title=='Lamine Yamal':
    repeat(1);settle('2023年4月先在一队首秀，5月代表巴萨竞技，此后继续在一队出场。',ref='extra0 pr3')
 if title=='Micky van de Ven':
    insert(1,'20299','Volendam II','2018–2021');settle('福伦丹二队参加成年联赛，同期与一队交叉，Opta 与荷兰赛季记录可见。','FC Volendam II','Jong FC Volendam',ref='pr1')
 if title=='Zinedine Zidane':
    insert(1,'16803','Cannes B','1987–1990');settle('赛季表含戛纳B队，1987/88有9场，1988/89有5场，随后在一队出场。','另列 AS Cannes B')
 if title=='Kevin De Bruyne':
    path.insert(2,dict(path[1],type='loan',loan=True,year='2012'));settle('切尔西签约后先回租亨克，再借到不来梅，之后才有切尔西正式出场。','题面缺租期 KFC Winterslag',ref='extra6')
 if title=='Alphonso Davies':
    repeat(3);settle('温哥华二队单列。加盟拜仁后先在一队出场，随后在二队有正式比赛，之后继续效力一队。',ref='pr5')
 if title=='Jonathan Tah':
    repeat(1);settle('汉堡一队德国杯首秀在2013年8月，之后为二队和一队出场。租往杜塞尔多夫后转会。',ref='pr4')
 if title=='Andrea Cambiaso':
    settle('所借为2017/18赛季的 Albissola 2010，德文指向同地后来的 Albissole 1909，采用原队。','德文多列 → Albissole 1909',ref='extra10')
 if title=='Maicon (footballer, born 1981)':
    settle('克里西乌马早期为青训，当地报道确认2019年回到该队前未为其职业队上场。最后的青训和职业首秀均在克鲁塞罗。')
    urls.extend(['https://ge.globo.com/sc/futebol/times/criciuma/noticia/sem-marcar-aposentadoria-maicon-fala-da-volta-apos-ano-parado-como-andar-de-bicicleta.ghtml','https://www.alesc.sc.gov.br/wp-content/uploads/diarios/6180dia.pdf#page=32','https://www.goal.com/br/listas/maiores-revelacoes-base-cruzeiro/blt74eb0c8dbcfe602e'])
 if title=='Lilian Thuram':why.append('顺序 · 枫丹白露的成年出场不明，摩纳哥B有1989/90和1990/91赛季记录')
 if title=='Willian Pacho':
    path.insert(2,dict(path[1],year='2020–2022'))
    insert(2,'62074','Independiente Juniors','2020')
    settle('2019年在山谷独立一队首秀，2020年为独立青年队参加厄乙，后再为山谷独立一队出场。','德文多列 Independiente del Valle B')
    urls.append('https://www--worldfootball--net.c.hs-data.com/person/pe533417/willian-pacho/')
 if title=='Lilian Thuram':
    urls.append('https://www.fff.fr/equipe-nationale/joueur/8540-thuram-lilian/fiche.html')
    notes.append('法国足协记录1990年7月加盟摩纳哥，和赛季表所列1989/90摩纳哥B队时间冲突。')
 if title=='Mateo Retegui':why.append('回归 · 博卡首秀与拉普拉塔租借跨自然年，须用具体比赛日期排序')
 if title=='Ivan Rakitić':why.append('青训 · Nordstern Basel 联赛0场，需确认其为青训还是成年队')
 if title=='Gregory van der Wiel':
    # Check Dutch academy return from Haarlem.
    settle('青训回到阿贾克斯，以最后的青训队出题。')
 if title=='Philipp Lahm':settle('外租斯图加特前曾替拜仁一队参加欧冠，故保留两段拜仁一队。',ref='extra7')
 if title=='Ricardo Carvalho':settle('1998/99赛季在波尔图有1场，故莱萨与塞图巴尔两次租借之间保留波尔图。')
 if title=='Alessandro Bastoni':settle('被国米签下后回租亚特兰大，再借到帕尔马，国米首秀在两次租借之后。',ref='extra5')
 if title=='William Saliba':settle('圣埃蒂安B、一队、回租，尼斯及马赛外租，2022年才为阿森纳一队出场。')
 if title=='Petr Čech':settle('切尔西U23为年龄组联赛，未加入成年俱乐部轨迹。')
 if title=='Konrad Laimer':settle('列弗林为独立参加奥乙的合作队，与萨尔茨堡分开。',ref='extra11')
 if title=='Christian Pulisic':
    path.insert(2,dict(path[1],type='loan',loan=True,year='2019'));settle('2019年冬季切尔西签约后回租多特，春季仍有多特出场。','题面缺租期 Bor. Dortmund')
 if title=='Fernando Torres':
    path[:]=[s for s in path if not(s['tmClub']=='5' and s['type']=='first')];settle('米兰买断后随即外租马竞，永久转会阶段未再代表米兰上场。','联赛0场，需查杯赛 AC Milan')
 if title=='Julián Álvarez':settle('曼城签约后回租河床，曼城出场在回租后。')
 if title=='Thierry Henry':settle('2012年冬季短租阿森纳，前后红牛均有完整出场赛季。','赛季无法唯一定位母队出场 New York Red Bulls')
 if title=='Reece James':settle('从切尔西发展队外租维冈，切尔西一队出场始于2019年。')
 if title=='Gary Neville':settle('青训和成年生涯仅曼联。')
 if title=='David Raya':settle('2014年外租绍斯波特，2015年才为布莱克本一队首秀。','赛季无法唯一定位母队出场 Blackburn Rovers')
 if title=='Wojciech Szczęsny' and not any(x['club']=='Arsenal' for x in path[1:2]):
    path.insert(1,dict(path[0],type='first',year='2009'));settle('2009年9月联赛杯已有阿森纳首秀，11月才外租布伦特福德。','赛季无法唯一定位母队出场 Arsenal')
 if title=='Ashley Cole':
    if path[1]['club']!='Arsenal':path.insert(1,dict(path[0],type='first',year='1999'))
    settle('1999年联赛杯首秀，2000年外租水晶宫，回归后再次出场。','赛季无法唯一定位母队出场 Arsenal')
 if title=='Giuliano Simeone':
    if path[2]['club']!='Atlético Madrid':path.insert(2,dict(path[0],type='first',year='2022'))
    settle('2022年4月完成一队首秀，随后分别外租萨拉戈萨与阿拉维斯，再回马竞。','赛季无法唯一定位母队出场 Atlético Madrid')
 if title=='Jack Grealish' and path[1]['club']=='Notts County':settle('诺茨郡外租在维拉首秀前，2014年5月才替维拉上场。','赛季无法唯一定位母队出场 Aston Villa')
 if title=='Luka Modrić' and path[1]['loan']:settle('先后外租莫斯塔尔和扎普雷希奇，2005年回萨格勒布迪纳摩上场。','赛季无法唯一定位母队出场 Dinamo Zagreb')
 if title=='James Maddison':
    if not any(s['club']=='Norwich City' for s in path[1:4]):path.insert(3,dict(next(s for s in path if s['club']=='Norwich City'),year='2016'))
    settle('诺维奇在2016年8月联赛杯已使用他，之后外租阿伯丁，2017年回归。','赛季无法唯一定位母队出场 Norwich City')
 if title in ['Frenkie de Jong','Manuel Locatelli','Benjamin Pavard','Manuel Akanji','Antony (footballer, born 2000)','Rodrigo De Paul','Edgar Davids','Lukas Podolski']:
    # Confirm that no extra return to the parent can fit between loan and direct transfer.
    for s in path:
        if s.get('spell') and s.get('dated') and s['spell'][0]<=s['dated'][0]<=s['dated'][1]<=s['spell'][1]:
            settle(s['club']+'逐场日期落在同一效力期内，租期后未见母队再次出场。','赛季无法唯一定位母队出场 '+s['club'])
 if title=='Nico Schlotterbeck' and [s['club'] for s in path].count('SC Freiburg')==3:settle('弗赖堡一队外租前后均有比赛。','赛季无法唯一定位母队出场 SC Freiburg')
 if title=='Rio Ferdinand' and [s['club'] for s in path].count('West Ham United')==3:settle('西汉姆一队于1996年5月首秀，伯恩茅斯租期在其后。','赛季无法唯一定位母队出场 West Ham United')
 if title=='Alessandro Buongiorno':
    if path[1]['club']!='Torino':path.insert(1,dict(path[0],type='first',year='2018'))
    settle('2018年意甲已有都灵出场，之后借到卡尔皮、特拉帕尼，中间都灵是否再次上场须另查。')
 if title=='Alessandro Buongiorno':why.append('回归 · 两次外租之间是否为都灵上场待查')
 if title=='Kingsley Coman':why.append('顺序 · 巴黎一队和二队交叉期的先后待查')
 if title=='Lukas Podolski':why.append('顺序 · 拜仁二队出场后的一队阶段尚需定位')
 if title=='Ibrahima Konaté':settle('本人访谈确认索肖青训及一队经历在加盟莱比锡之前。','青训 · 英德最后阶段不一致 Sochaux',ref='manual3')
 if title=='Pedri':
    path.insert(2,dict(path[1],type='loan',loan=True,year='2019–2020'))
    settle('2019年巴萨签下后回租拉斯帕尔马斯，次年夏天加入巴萨。','转会表标租借 Las Palmas','题面缺租期 UD Las Palmas',ref='manual0')
 if title=='Deniz Undav':
    path.insert(5,dict(path[4],type='loan',loan=True,year='2022'))
    settle('冬窗签约布莱顿后回租圣吉罗斯至赛季结束。','题面缺租期 Union SG',ref='final10')
 if title=='Marcos Llorente':
    path.insert(2,dict(path[0],type='first',year='2015–2016'))
    settle('2015年10月已为皇马一队上场，租往阿拉维斯后回归。','赛季无法唯一定位母队出场 Real Madrid 2015',ref='final4')
 if title=='Marc Cucurella':
    path.insert(2,dict(path[0],type='first',year='2017'))
    settle('2017年国王杯为巴萨一队唯一正式出场，在埃瓦尔租期之前。','赛季无法唯一定位母队出场 Barcelona 2017','母队实际出场阶段未知 Barcelona',ref='final3')
 if title=='Ronald Araújo':settle('利物浦确认2026/27赛季租借。','借出日期不唯一 → Liverpool','未印证借入 → Liverpool',ref='final13')
 stage={'John Stones':('Inter Milan','final14'),'Sandro Tonali':('Tottenham Hotspur','final17'),'Gabriel Martinelli':('Al-Hilal','final16'),'Ollie Watkins':('Al-Hilal','final37'),'Aymeric Laporte':('Basconia','manual13'),'Iñaki Williams':('Basconia','manual14'),'Unai Simón':('Basconia','manual12')}
 if title in stage:
    team,ref=stage[title];settle(team+' 有俱乐部或赛事数据出场记录。','此阶段未交叉证实 '+team,ref=ref)
 if title=='Nacho (footballer, born 1990)':
    insert(1,'2868','Real Madrid C','2007–2008')
    settle('2007年12月20日为皇马C队参加足协杯，先于卡斯蒂亚。')
    urls.append('https://www.bdfutbol.com/es/p/j200113.html?pc=1')
 if title=='Sergio Busquets':
    insert(1,'63954','Barcelona C','2006–2007')
    settle('2006/07赛季西丙为巴萨C队上场一次。')
    urls.append('https://www.lapreferente.com/J56213C25744/inter-de-miami/C25744-57/copa-mundial-de-clubes-grupo-a/widget.html')
 if title=='Juan Mata':
    settle('本人记述从皇马青年队直接晋升卡斯蒂亚。')
    urls.append('https://juanmata8.com/en/bio/')
 if title=='Granit Xhaka':
    insert(1,'5299','FC Basel U21','2008–2010')
    settle('巴塞尔U21参加瑞士成年联赛，德语表及赛季记录均有列出。')
    urls.append('https://rwe-portal.de/spieler/granit-xhaka/karriere')
 if title in ('Federico Dimarco','Matheus Cunha'):why.append('预备队 · 锡永U21有出场记录，与一队阶段的先后待确认')
 if title=='Memphis Depay':why.append('预备队 · PSV U21记录须区分青年联赛和荷乙')
 if id=='legend-messi-rat':why[:]=['身份 · 梅老鼠为特殊卡，尚无可单独对应的真人身份，不能重复计入梅西']
 if id=='cn-103':why[:]=['身份 · HHD 无可对应的实名职业球员资料']
 return r

