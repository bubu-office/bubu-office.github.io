// ==UserScript==
// @name         問長生宗門・弟子資質天賦分隊助手
// @namespace    wcs-sect-auto-chen
// @version      1.4.24
// @description  依資質與天賦替內門排名，自動補任執事／長老、派駐建築，分隊建議，自動派隊採集，自動招募外門。中文浮動面板，各功能可單獨開關，預設試跑。
// @match        https://wcs-sect.jumo.workers.dev/client/*
// @match        https://wcs-sect-seven.jumo.workers.dev/client/*
// @run-at       document-start
// @grant        none
// @noframes
// @inject-into  page
// @updateURL    https://raw.githubusercontent.com/bubu-office/bubu-office.github.io/main/wcs-sect/wcs_sect_auto.user.js
// @downloadURL  https://raw.githubusercontent.com/bubu-office/bubu-office.github.io/main/wcs-sect/wcs_sect_auto.user.js
// ==/UserScript==

/*
 * v0.3（2026-12-16，瀨戶環奈接手）：加欄位診斷按鈕、派駐改逐棟計總加成（含境界）、執事看單項最高產量天賦、長老不計隨師、招募依聚落類型取每趟上限並扣在途招募、分隊不拉駐守者、季末留任參考排名。公開程式碼無法從外部確認欄位（資產檔名未公開），請先試跑按「欄位診斷」複製報告回傳確認。
 * 草稿 v0.2（2026-12-16）。v0.1 已在登入帳號試跑成功：能借用遊戲連線、直接讀遊戲資料、列出 48 名內門。
 * v0.2 新增：天賦詞綴比對、身分欄（掌門／親傳／真傳）、自動派隊採集、自動招募外門。這些新增部分【待驗證】。
 *
 * 指令（從遊戲程式碼讀出）：
 *   appoint {id, post:"elder"|"deacon"|null, hall:null}
 *   namedJob {id, job:"b:<建築id>"|null}
 *   teamForm {n:<外門人數>, named:[id...], from, fleet, manual}
 *   march 採集 {teamId, from, region, x, y, mode:"gather"}
 *   march 外門招募 {teamId 或 n/named/fleet, from, x, y, region, mode:"recruit", count, manual}
 * 弟子欄位：name, hero, identity(inner/personal/true), mentor, apt, grade, realm, talents[詞綴id], post, job,
 *   busy, away, hurtUntil, race, at
 * 隊伍：phase idle(宗內待命)/wait(野外待命)/out/back/gather/stay/train/battle…；target{x,y}
 * 外門：headcount.unnamed / capacity.unnamed / outerRoom / outerTrips{village,town,city} / nearSettle{x,y}
 * 資源：res.stone/mat/herb（或 stock）
 */
(function (root) {
  'use strict';

  var GRADES = ['huang', 'xuan', 'di', 'tian', 'xian', 'shen'];
  var GRADE_NAME = { huang: '黃', xuan: '玄', di: '地', tian: '天', xian: '仙', shen: '神' };
  var GRADE_MUL = { huang: [0.95, 0.98], xuan: [1, 1], di: [1.04, 1.03], tian: [1.08, 1.06], xian: [1.12, 1.09], shen: [1.16, 1.12] };
  var REALM_NAME = ['凡胎', '鍛體', '感氣', '聚氣', '煉氣', '築基', '結丹', '元嬰', '化神', '煉虛', '合道', '渡劫', '登仙', '真仙', '玄仙', '金仙', '太乙', '大羅', '無極', '逍遙'];
  var POST_NAME = { elder: '長老', deacon: '執事', peak: '峰主', hall: '堂主' };
  var IDENTITY_NAME = { inner: '內門', personal: '親傳', true: '真傳' };
  var SEATS = { elder: [1, 5, 10, 15], deacon: [1, 3, 5, 7, 9, 12, 15, 18] };
  var ELDER_REALM = 4;
  var STAFFABLE = { mine: '靈石礦', field: '採材場', garden: '藥圃', library: '藏經閣' }; // 煉丹房/煉器坊不能用 namedJob 派駐（伺服器回「只能派到已落成的資源建築」）
  var MAX_STAFF = 100;
  var EFF_SHORT = { study: '研習', insight: '感悟', garden: '藥圃', alchemy: '煉丹', receivedHeal: '受療', gather: '採集', hp: '生命', teaching: '傳功', forge: '煉器', atk: '攻擊', qi: '真氣', heal: '治療', pillXw: '丹藥修為', move: '移速', tripYield: '歷練收成', def: '防禦', movingDr: '移動減傷', tutor: '教徒', mine: '靈石礦', hit: '命中', eliteOutput: '對首領', evade: '閃避', attack: '普攻', controlResist: '抗控', cultivate: '修煉', debuffDurationReduce: '減負面', penetration: '穿透', shield: '護盾', field: '採材場', pupil: '隨師', qiRegen: '回氣', area: '範圍', escape: '免戰死', cooldown: '冷卻', grow: '育草', find: '寶箱', skill: '招式', crit: '暴擊', dr: '減傷', lifeSteal: '吸血' };

  var DEFAULTS = {
    panelOpen: true,
    rankOn: true,
    officeOn: false,
    officeReplace: false,
    jobOn: false,
    jobReplace: false,
    jobOrder: ['mine', 'field', 'garden', 'library', 'alchemy', 'forge'],
    jobKeepIdle: 0,
    teamSuggest: true,
    autoFormOn: false,
    formOuter: 0,
    teamLimitGuess: 5,
    teamSize: 5,
    kinBonus: true,
    dispatchOn: false,
    dispatchTarget: null,
    recruitOuterOn: false,
    councilOn: false,
    craftOn: false,
    forgeOn: false,
    forgeApt: 60,
    forgeTop: 30,
    exploreOn: false,
    towerOn: false,
    openingOn: false,
    buildOn: false,
    techOn: false,
    towerInner: 12,
    towerOuter: 100,
    breakOn: false,
    breakAptMin: 60,
    breakOuterOn: false,
    breakStoneMin: 10000,
    rebirthOn: false,
    rebirthApt: 60,
    dismissOn: false,
    exploreRange: 40,
    exploreDepth: 10,
    exploreTeams: 1,
    craftQty: 5,
    lineStaff: 5,
    reservePct: 0.2,
    reserve: { stone: 5000, mat: 5000, herb: 3000 },
    recruitPerRound: 20,
    recruitTeams: 1,
    recruitEscort: 1,
    w: { apt: 1, grade: 8, talent: 5, realm: 6, xwh: 0.02 },
    intervalMin: 90,
    intervalMax: 180,
    cmdGapMin: 2000, cmdGapMax: 4000,
    maxCmdsPerRound: 30,
    dryRun: true
  };

  /* 天賦詞綴表（遊戲程式碼，共 400 條）：id → [名稱, 詞綴品級首字, 已乘品級倍率的效果] */
  var TALENTS = {"role01":["穿越者","s",{"study":0.32,"insight":1}],"role02":["藥奴","t",{"garden":0.162,"alchemy":0.135,"receivedHeal":0.081}],"role03":["山野村夫","d",{"gather":0.144,"hp":0.072}],"role04":["落第書生","x",{"study":0.132,"teaching":0.11}],"role05":["打鐵學徒","d",{"forge":0.168,"atk":0.036}],"role06":["採珠人","t",{"qi":0.081,"gather":0.108}],"role07":["走方郎中","d",{"heal":0.12,"pillXw":0.12}],"role08":["驛卒","x",{"move":0.088,"tripYield":0.088}],"role09":["牧童","x",{"move":0.055,"garden":0.088,"gather":0.066}],"role10":["鏢師","d",{"def":0.072,"movingDr":0.048}],"role11":["私塾先生","d",{"tutor":0.144,"study":0.096}],"role12":["礦洞雜役","d",{"mine":0.168,"hp":0.06}],"role13":["獵戶","x",{"hit":0.088,"eliteOutput":0.077}],"role14":["渡船人","x",{"evade":0.044,"gather":0.088}],"role15":["酒坊小工","t",{"alchemy":0.135,"qi":0.054,"pillXw":0.108}],"role16":["戲班武生","x",{"attack":0.088,"evade":0.033}],"role17":["廟祝","x",{"controlResist":0.088,"cultivate":0.066}],"role18":["更夫","x",{"hit":0.066,"debuffDurationReduce":0.088}],"role19":["石匠","x",{"mine":0.11,"penetration":0.055}],"role20":["織錦匠","d",{"shield":0.12,"field":0.12}],"role21":["山門掃役","x",{"pupil":0.132,"qi":0.044}],"role22":["丹童","d",{"alchemy":0.168,"qiRegen":0.096}],"role23":["劍侍","x",{"attack":0.066,"penetration":0.044}],"role24":["符紙商","x",{"area":0.066,"tripYield":0.11}],"role25":["靈田佃戶","d",{"garden":0.168,"cultivate":0.06}],"role26":["棺材鋪夥計","h",{"field":0.1,"controlResist":0.1}],"role27":["流浪琴師","x",{"area":0.088,"heal":0.066}],"role28":["錢莊學徒","x",{"tripYield":0.132,"study":0.066}],"role29":["逃荒客","x",{"hp":0.055,"escape":0.33}],"role30":["說書人","t",{"tutor":0.135,"insight":0.405}],"role31":["王府門客","x",{"study":0.105,"cooldown":0.045}],"role32":["前朝遺臣","d",{"controlResist":0.12,"tutor":0.096}],"role33":["海上散修","x",{"qi":0.077,"area":0.055}],"role34":["守墓人","d",{"debuffDurationReduce":0.12,"eliteOutput":0.072}],"role35":["山寨軍師","t",{"hit":0.0675,"tripYield":0.1485}],"role36":["御獸園丁","d",{"garden":0.096,"receivedHeal":0.096,"shield":0.048}],"role37":["採藥客","t",{"gather":0.135,"grow":0.162}],"role38":["失籍仙吏","x",{"teaching":0.18,"cooldown":0.03}],"role39":["幽冥引路人","t",{"escape":0.54,"move":0.081}],"role40":["山神廟孤兒","x",{"cultivate":0.105,"find":0.6}],"past01":["仙人指路","x",{"cultivate":0.15,"pupil":0.24}],"past02":["寒窗十載","x",{"study":0.11,"controlResist":0.044}],"past03":["丹霞世家","d",{"alchemy":0.144,"pillXw":0.12}],"past04":["礦脈人家","x",{"mine":0.132,"qiRegen":0.044}],"past05":["獵戶傳家","x",{"gather":0.077,"hit":0.066}],"past06":["靠山吃山","h",{"field":0.08,"hp":0.04}],"past07":["百草薰身","x",{"receivedHeal":0.088,"garden":0.11}],"past08":["行商萬里","d",{"tripYield":0.144,"move":0.06}],"past09":["劍塚守夜","t",{"attack":0.0945,"qi":0.054}],"past10":["醫家後人","d",{"heal":0.108,"receivedHeal":0.072}],"past11":["孤舟為家","h",{"move":0.04,"qi":0.04}],"past12":["兵荒餘生","x",{"hp":0.044,"escape":0.308}],"past13":["古寺寄養","d",{"controlResist":0.12,"qiRegen":0.072}],"past14":["雷火焚林","t",{"debuffDurationReduce":0.135,"skill":0.054}],"past15":["妖穴脫身","t",{"eliteOutput":0.1215,"evade":0.0405}],"past16":["海市奇遇","d",{"find":0.84,"tripYield":0.072}],"past17":["工坊長大","x",{"forge":0.11,"def":0.033}],"past18":["名門棄徒","t",{"study":0.1485,"atk":0.0405}],"past19":["田間拾穗","h",{"garden":0.06,"gather":0.05}],"past20":["茶山出身","x",{"grow":0.11,"cultivate":0.044}],"past21":["書庫失火","t",{"study":0.162,"teaching":0.108}],"past22":["前世夢痕","x",{"insight":0.9,"study":0.15}],"past23":["牧場舊事","d",{"hp":0.072,"move":0.048}],"past24":["染坊學藝","x",{"area":0.055,"field":0.088}],"past25":["家傳棋譜","d",{"cooldown":0.036,"hit":0.06}],"past26":["雪嶺求學","x",{"pupil":0.11,"debuffDurationReduce":0.066}],"past27":["破廟聽經","d",{"cultivate":0.084,"tutor":0.072}],"past28":["祖傳爐火","x",{"forge":0.18,"alchemy":0.18}],"past29":["走失山林","d",{"escape":0.36,"gather":0.096}],"past30":["井邊長大","h",{"qiRegen":0.06,"qi":0.02}],"past31":["風雪戍邊","t",{"def":0.081,"controlResist":0.081}],"past32":["大旱尋泉","d",{"garden":0.12,"find":0.6}],"past33":["市井百戲","x",{"evade":0.033,"hit":0.055}],"past34":["懸崖採芝","t",{"gather":0.135,"movingDr":0.081}],"past35":["祖居渡口","d",{"move":0.084,"insight":0.288}],"past36":["千里尋親","t",{"move":0.081,"escape":0.594}],"past37":["幽冥還陽","x",{"escape":0.84,"qi":0.09}],"past38":["百家寄食","d",{"tutor":0.096,"receivedHeal":0.096}],"past39":["龍門觀潮","x",{"area":0.12,"insight":0.84}],"past40":["古碑拓經","s",{"study":0.28,"cultivate":0.2}],"fate01":["氣運之子","s",{"find":1,"insight":0.8}],"fate02":["天道垂青","s",{"cultivate":0.24,"escape":1}],"fate03":["逢凶化吉","x",{"escape":0.96,"evade":0.045}],"fate04":["福星高照","x",{"find":1,"tripYield":0.12}],"fate05":["鴻運當頭","x",{"crit":0.075,"find":1}],"fate06":["錦鯉引路","t",{"gather":0.108,"find":1}],"fate07":["天降橫財","t",{"tripYield":0.216,"mine":0.081}],"fate08":["否極泰來","t",{"escape":0.594,"receivedHeal":0.108}],"fate09":["大難不死","t",{"escape":0.81,"hp":0.0405}],"fate10":["紫氣東來","t",{"cultivate":0.108,"qiRegen":0.135}],"fate11":["心想事成","d",{"find":0.912,"study":0.072}],"fate12":["吉人天相","d",{"escape":0.432,"shield":0.084}],"fate13":["貴人相助","d",{"pupil":0.168,"insight":0.288}],"fate14":["藥緣深厚","d",{"find":0.72,"pillXw":0.144}],"fate15":["靈獸報恩","d",{"gather":0.108,"escape":0.24}],"fate16":["時來運轉","d",{"crit":0.036,"tripYield":0.096}],"fate17":["順風順水","x",{"move":0.066,"gather":0.055}],"fate18":["小有偏財","x",{"tripYield":0.088,"mine":0.055}],"fate19":["柳暗花明","x",{"find":0.55,"escape":0.22}],"fate20":["好夢成真","x",{"insight":0.374,"qiRegen":0.044}],"fate21":["失而復得","x",{"find":0.55,"tripYield":0.044}],"fate22":["吉星入命","x",{"controlResist":0.055,"escape":0.264}],"fate23":["雨後拾菌","h",{"gather":0.04,"garden":0.05}],"fate24":["開門見喜","h",{"cultivate":0.04,"crit":0.01}],"fate25":["路遇甘泉","h",{"move":0.03,"qiRegen":0.04}],"fate26":["一葉避劫","x",{"evade":0.033,"escape":0.22}],"fate27":["靈雨隨行","d",{"grow":0.144,"garden":0.096}],"fate28":["險中得寶","t",{"find":1,"eliteOutput":0.054}],"fate29":["命有雙星","x",{"pupil":0.18,"tutor":0.18}],"fate30":["撥雲見日","d",{"insight":0.48,"debuffDurationReduce":0.072}],"fate31":["化險為夷","t",{"escape":0.648,"movingDr":0.0675}],"fate32":["洞天有約","x",{"find":1,"insight":0.66}],"temper01":["憨厚","h",{"hp":0.04,"receivedHeal":0.04}],"temper02":["慢性子","h",{"def":0.04,"qiRegen":0.03}],"temper03":["好奇心重","h",{"insight":0.28,"gather":0.03}],"temper04":["愛乾淨","h",{"garden":0.06,"alchemy":0.04}],"temper05":["守禮","x",{"pupil":0.132,"controlResist":0.044}],"temper06":["冒進","x",{"atk":0.066,"move":0.066,"def":-0.015}],"temper07":["小心眼","x",{"hit":0.066,"crit":0.022}],"temper08":["膽小謹慎","x",{"evade":0.044,"escape":0.308,"atk":-0.01}],"temper09":["不服輸","x",{"attack":0.077,"study":0.055}],"temper10":["樂善好施","x",{"heal":0.077,"tutor":0.055}],"temper11":["喜靜","x",{"cultivate":0.066,"controlResist":0.055}],"temper12":["急脾氣","x",{"cooldown":0.044,"move":0.044,"qi":-0.01}],"temper13":["節儉","x",{"tripYield":0.088,"field":0.066}],"temper14":["事必躬親","d",{"mine":0.096,"field":0.096,"garden":0.096}],"temper15":["隨遇而安","d",{"debuffDurationReduce":0.12,"cultivate":0.084}],"temper16":["樂天知命","d",{"receivedHeal":0.096,"escape":0.408}],"temper17":["豪爽仗義","d",{"shield":0.096,"hp":0.06}],"temper18":["愛鑽牛角尖","d",{"study":0.168,"hit":0.048,"move":-0.01}],"temper19":["睚眥必報","d",{"crit":0.048,"attack":0.048}],"temper20":["見獵心喜","d",{"eliteOutput":0.096,"move":0.072}],"temper21":["能言善道","d",{"tutor":0.12,"teaching":0.096}],"temper22":["吃苦耐勞","d",{"hp":0.06,"field":0.12,"mine":0.072}],"temper23":["志向遠大","t",{"cultivate":0.1215,"study":0.108}],"temper24":["恃才傲物","t",{"atk":0.0945,"skill":0.054,"def":-0.02}],"temper25":["沉著冷靜","t",{"controlResist":0.1485,"hit":0.0945}],"temper26":["惜命如金","t",{"escape":0.81,"evade":0.054,"attack":-0.01}],"temper27":["愛湊熱鬧","t",{"tripYield":0.135,"area":0.0945}],"temper28":["面冷心熱","t",{"def":0.054,"heal":0.1215,"shield":0.054}],"temper29":["尋根究底","t",{"study":0.135,"insight":0.594}],"temper30":["行事果決","x",{"cooldown":0.075,"crit":0.06}],"temper31":["豁達大度","x",{"debuffDurationReduce":0.18,"tutor":0.15}],"temper32":["獨來獨往","x",{"move":0.135,"evade":0.075}],"gift01":["五氣朝元","s",{"hp":0.08,"qi":0.12,"cultivate":0.16}],"gift02":["天生劍心","x",{"atk":0.075,"penetration":0.09}],"gift03":["一心二用","x",{"study":0.18,"cooldown":0.06}],"gift04":["金靈入竅","t",{"penetration":0.0945,"forge":0.108}],"gift05":["木靈親和","t",{"grow":0.189,"heal":0.081}],"gift06":["水靈親和","t",{"qi":0.081,"qiRegen":0.162}],"gift07":["火靈親和","t",{"skill":0.0675,"alchemy":0.135}],"gift08":["土靈親和","t",{"def":0.081,"mine":0.135}],"gift09":["雷靈變異","x",{"crit":0.075,"skill":0.06}],"gift10":["風靈變異","x",{"move":0.15,"area":0.105}],"gift11":["冰心生寒","x",{"controlResist":0.18,"shield":0.12}],"gift12":["聚氣成珠","d",{"qi":0.096,"cooldown":0.024}],"gift13":["吐納綿長","d",{"qiRegen":0.144,"hp":0.048}],"gift14":["靈犀一點","d",{"insight":0.48,"study":0.072}],"gift15":["金聲玉振","d",{"area":0.084,"qi":0.048}],"gift16":["過目識藥","d",{"garden":0.12,"pillXw":0.12}],"gift17":["耳聰目明","x",{"hit":0.077,"gather":0.044}],"gift18":["善用巧勁","x",{"attack":0.055,"field":0.066}],"gift19":["內息自調","x",{"qiRegen":0.088,"receivedHeal":0.044}],"gift20":["指尖含春","x",{"heal":0.066,"grow":0.088}],"gift21":["生知水脈","x",{"gather":0.066,"mine":0.088}],"gift22":["手穩眼快","h",{"hit":0.04,"forge":0.06}],"gift23":["耐得枯坐","h",{"cultivate":0.05,"qi":0.02}],"gift24":["善辨寒熱","h",{"alchemy":0.08,"pillXw":0.04}],"gift25":["聽風辨位","x",{"hit":0.066,"evade":0.033}],"gift26":["有教無類","d",{"tutor":0.144,"teaching":0.072}],"gift27":["法印天成","d",{"cooldown":0.048,"shield":0.06}],"gift28":["飛花摘葉","d",{"crit":0.036,"hit":0.096}],"gift29":["氣貫長虹","t",{"atk":0.0675,"qi":0.081}],"gift30":["借力打力","t",{"def":0.0675,"attack":0.081}],"gift31":["丹田如海","t",{"qi":0.162,"qiRegen":0.081}],"gift32":["回春妙手","t",{"heal":0.162,"cooldown":0.0405}],"gift33":["萬物通感","d",{"gather":0.096,"find":0.72}],"gift34":["百鍊識真","d",{"forge":0.144,"penetration":0.036}],"gift35":["無師自通","x",{"study":0.088,"insight":0.22}],"gift36":["見招拆招","x",{"def":0.044,"hit":0.066}],"gift37":["臨陣悟法","d",{"skill":0.048,"insight":0.432}],"gift38":["神完氣足","t",{"hp":0.0945,"qi":0.0945}],"gift39":["天生道種","x",{"cultivate":0.195,"controlResist":0.105}],"gift40":["百竅通明","s",{"cooldown":0.1,"study":0.28,"qi":0.08}],"wit01":["聞一悟十","s",{"study":0.4,"pupil":0.24}],"wit02":["觀天演道","s",{"insight":1.44,"cooldown":0.1}],"wit03":["過目不忘","x",{"study":0.24,"teaching":0.12}],"wit04":["觸類旁通","x",{"study":0.18,"alchemy":0.12,"forge":0.12}],"wit05":["料敵機先","x",{"evade":0.075,"hit":0.135}],"wit06":["算無遺策","t",{"tripYield":0.162,"escape":0.459}],"wit07":["抽絲剝繭","t",{"penetration":0.081,"study":0.108}],"wit08":["博聞強記","t",{"teaching":0.162,"insight":0.459}],"wit09":["一目十行","t",{"study":0.2025,"hit":0.054}],"wit10":["化繁為簡","t",{"cooldown":0.0675,"study":0.081}],"wit11":["心算如飛","d",{"forge":0.096,"cooldown":0.036}],"wit12":["巧解連環","d",{"penetration":0.06,"insight":0.36}],"wit13":["通曉古文","d",{"teaching":0.12,"study":0.072}],"wit14":["識微知著","d",{"find":0.84,"hit":0.06}],"wit15":["好為人師","d",{"tutor":0.132,"study":0.06}],"wit16":["因材施教","d",{"tutor":0.156,"heal":0.048}],"wit17":["臨機應變","d",{"evade":0.036,"cooldown":0.036}],"wit18":["明察秋毫","d",{"hit":0.12,"crit":0.024}],"wit19":["工於籌算","x",{"tripYield":0.088,"forge":0.066}],"wit20":["辨材識物","x",{"field":0.099,"find":0.33}],"wit21":["精通曆法","x",{"grow":0.121,"gather":0.044}],"wit22":["舉一反三","x",{"study":0.099,"pupil":0.066}],"wit23":["熟讀醫理","x",{"heal":0.077,"pillXw":0.066}],"wit24":["善記地形","x",{"gather":0.077,"move":0.044}],"wit25":["巧言善辯","x",{"tutor":0.066,"insight":0.264}],"wit26":["心思縝密","x",{"def":0.055,"debuffDurationReduce":0.044}],"wit27":["勤抄經卷","h",{"teaching":0.06,"study":0.04}],"wit28":["熟能生巧","h",{"attack":0.04,"forge":0.04}],"wit29":["識字斷句","h",{"study":0.06,"pupil":0.02}],"wit30":["認路不迷","h",{"move":0.04,"tripYield":0.02}],"wit31":["紙上談兵","d",{"eliteOutput":0.084,"study":0.096}],"wit32":["別出心裁","t",{"area":0.108,"forge":0.1215}],"bone01":["不滅金身","s",{"hp":0.2,"def":0.12,"dr":0.06}],"bone02":["九竅玲瓏體","s",{"qi":0.2,"cultivate":0.2,"qiRegen":0.16}],"bone03":["龍脊天成","x",{"atk":0.105,"hp":0.09}],"bone04":["鳳血藏心","x",{"receivedHeal":0.21,"escape":0.66}],"bone05":["玄武背甲","x",{"def":0.15,"dr":0.045}],"bone06":["無垢道胎","x",{"cultivate":0.165,"debuffDurationReduce":0.15}],"bone07":["九陰寒脈","t",{"qi":0.108,"shield":0.108}],"bone08":["純陽之體","t",{"hp":0.108,"controlResist":0.108}],"bone09":["風雷筋脈","t",{"move":0.108,"attack":0.081}],"bone10":["玉髓冰肌","t",{"def":0.0675,"debuffDurationReduce":0.135}],"bone11":["百草藥身","t",{"pillXw":0.243,"receivedHeal":0.108}],"bone12":["天生神力","d",{"atk":0.06,"field":0.072}],"bone13":["鐵骨錚錚","d",{"def":0.096,"hp":0.036}],"bone14":["鶴骨輕身","d",{"evade":0.048,"move":0.06}],"bone15":["虎背熊腰","d",{"hp":0.096,"mine":0.072}],"bone16":["氣脈悠長","d",{"qi":0.084,"qiRegen":0.096}],"bone17":["逆生骨","d",{"controlResist":0.144,"atk":0.036}],"bone18":["經絡寬廣","d",{"qi":0.084,"heal":0.072}],"bone19":["生有重瞳","d",{"hit":0.108,"evade":0.036}],"bone20":["血氣如潮","d",{"hp":0.072,"lifeSteal":0.0144}],"bone21":["肩寬力穩","x",{"def":0.044,"field":0.088}],"bone22":["筋長骨柔","x",{"evade":0.033,"debuffDurationReduce":0.066}],"bone23":["掌心生溫","x",{"heal":0.066,"qiRegen":0.066}],"bone24":["肺腑清健","x",{"hp":0.044,"cultivate":0.055}],"bone25":["足弓輕捷","x",{"move":0.066,"movingDr":0.033}],"bone26":["橫練筋骨","x",{"attack":0.044,"def":0.055}],"bone27":["丹田深藏","x",{"qi":0.066,"debuffDurationReduce":0.044}],"bone28":["骨密如石","x",{"def":0.066,"mine":0.044}],"bone29":["手長臂展","h",{"attack":0.05,"hit":0.02}],"bone30":["身輕如燕","h",{"move":0.05,"evade":0.01}],"bone31":["氣血充盈","h",{"hp":0.05,"qiRegen":0.02}],"bone32":["天庭飽滿","h",{"qi":0.03,"study":0.04}],"heart01":["道心不移","s",{"controlResist":0.36,"debuffDurationReduce":0.28}],"heart02":["心如明鏡","x",{"debuffDurationReduce":0.195,"hit":0.135}],"heart03":["無我之境","x",{"cultivate":0.15,"evade":0.075}],"heart04":["向死而生","x",{"escape":0.75,"atk":0.075}],"heart05":["赤子之心","t",{"pupil":0.189,"cultivate":0.0945}],"heart06":["不動如山","t",{"dr":0.054,"controlResist":0.135}],"heart07":["慈悲為懷","t",{"heal":0.135,"tutor":0.108}],"heart08":["苦修成性","t",{"cultivate":0.135,"hp":0.054}],"heart09":["劍心澄澈","t",{"penetration":0.081,"debuffDurationReduce":0.1215}],"heart10":["寵辱不驚","d",{"controlResist":0.096,"def":0.06}],"heart11":["守拙抱樸","d",{"attack":0.084,"cultivate":0.048}],"heart12":["清心寡欲","d",{"cultivate":0.096,"qiRegen":0.048}],"heart13":["臨危不亂","d",{"shield":0.096,"hit":0.072}],"heart14":["百折不撓","d",{"hp":0.072,"debuffDurationReduce":0.096}],"heart15":["知止知足","d",{"escape":0.36,"cultivate":0.084}],"heart16":["心懷蒼生","d",{"shield":0.084,"heal":0.072}],"heart17":["虛心受教","x",{"pupil":0.121,"study":0.044}],"heart18":["寧靜致遠","x",{"qiRegen":0.099,"insight":0.22}],"heart19":["持之以恆","x",{"cultivate":0.077,"attack":0.022}],"heart20":["重諾守信","x",{"tutor":0.088,"shield":0.044}],"heart21":["忍辱負重","x",{"controlResist":0.066,"hp":0.044}],"heart22":["心無旁騖","h",{"study":0.06,"hit":0.03}],"heart23":["安貧樂道","h",{"cultivate":0.04,"tripYield":0.04}],"heart24":["念舊惜緣","h",{"pupil":0.06,"tutor":0.04}],"soul01":["一魂千念","s",{"area":0.2,"cooldown":0.1,"controlResist":0.12}],"soul02":["燭照幽微","s",{"hit":0.28,"penetration":0.16,"find":1}],"soul03":["元神出竅","x",{"area":0.12,"evade":0.075}],"soul04":["魂燈長明","x",{"escape":0.75,"controlResist":0.18}],"soul05":["洞察天機","x",{"insight":0.84,"crit":0.075}],"soul06":["攝心靈目","t",{"hit":0.135,"skill":0.0675}],"soul07":["神遊太虛","t",{"insight":0.648,"qi":0.0945}],"soul08":["魂魄相守","t",{"debuffDurationReduce":0.1485,"escape":0.486}],"soul09":["照骨內觀","t",{"pillXw":0.189,"qiRegen":0.135}],"soul10":["心眼通明","d",{"evade":0.048,"hit":0.084}],"soul11":["識海生蓮","d",{"qiRegen":0.132,"controlResist":0.072}],"soul12":["聽山辨礦","d",{"mine":0.168,"find":0.48}],"soul13":["草木傳情","d",{"garden":0.108,"grow":0.12}],"soul14":["一念成盾","d",{"shield":0.12,"evade":0.024}],"soul15":["凝神入微","d",{"hit":0.096,"forge":0.096}],"soul16":["夢中授業","d",{"tutor":0.108,"teaching":0.096}],"soul17":["六識敏銳","x",{"hit":0.066,"debuffDurationReduce":0.055}],"soul18":["幽谷回音","x",{"area":0.066,"gather":0.055}],"soul19":["靈光乍現","x",{"crit":0.033,"insight":0.22}],"soul20":["神識堅實","x",{"controlResist":0.088,"qi":0.033}],"soul21":["感應靈泉","x",{"qiRegen":0.077,"gather":0.066}],"soul22":["夜目","h",{"hit":0.05,"evade":0.01}],"soul23":["善聽脈息","h",{"heal":0.05,"hit":0.03}],"soul24":["魂夢安寧","h",{"qiRegen":0.05,"debuffDurationReduce":0.04}],"combat01":["萬法歸一","s",{"skill":0.16,"cooldown":0.1,"area":0.08}],"combat02":["劍氣凌霄","s",{"atk":0.12,"crit":0.1,"penetration":0.08}],"combat03":["破軍之勢","x",{"eliteOutput":0.18,"penetration":0.075}],"combat04":["移形換影","x",{"evade":0.075,"movingDr":0.12}],"combat05":["拳意通神","x",{"attack":0.15,"atk":0.06}],"combat06":["以守為攻","t",{"def":0.081,"crit":0.054}],"combat07":["乘風御劍","t",{"move":0.108,"skill":0.054}],"combat08":["氣透重甲","t",{"penetration":0.1215,"attack":0.054}],"combat09":["斬妖熟手","t",{"eliteOutput":0.162,"hit":0.0675}],"combat10":["回身望月","t",{"evade":0.0675,"attack":0.0675}],"combat11":["長拳開路","d",{"attack":0.084,"area":0.06}],"combat12":["飛燕穿林","d",{"move":0.084,"evade":0.036}],"combat13":["點穴識脈","d",{"hit":0.072,"penetration":0.06}],"combat14":["綿裡藏針","d",{"crit":0.048,"penetration":0.036}],"combat15":["八方藏身","d",{"movingDr":0.084,"evade":0.036}],"combat16":["御氣成牆","d",{"shield":0.108,"def":0.048}],"combat17":["烈火燎原","d",{"area":0.096,"skill":0.036}],"combat18":["借血還元","d",{"lifeSteal":0.0192,"qiRegen":0.072}],"combat19":["擒王手","d",{"eliteOutput":0.108,"attack":0.036}],"combat20":["拳腳俐落","x",{"attack":0.066,"move":0.033}],"combat21":["身隨步轉","x",{"movingDr":0.055,"hit":0.044}],"combat22":["拆招老練","x",{"def":0.055,"evade":0.022}],"combat23":["快手結印","x",{"cooldown":0.033,"skill":0.022}],"combat24":["聽勁卸力","x",{"dr":0.033,"controlResist":0.044}],"combat25":["縱身追敵","x",{"move":0.077,"atk":0.022}],"combat26":["熟讀妖譜","x",{"eliteOutput":0.077,"hit":0.033}],"combat27":["飛石百中","x",{"hit":0.077,"attack":0.033}],"combat28":["站樁紮實","h",{"def":0.04,"controlResist":0.03}],"combat29":["跌打熟手","h",{"receivedHeal":0.07,"hp":0.02}],"combat30":["臂力過人","h",{"atk":0.03,"attack":0.02}],"combat31":["步履靈活","h",{"movingDr":0.03,"evade":0.02}],"combat32":["開山勁","t",{"penetration":0.0945,"atk":0.054}],"trade01":["丹器雙絕","s",{"alchemy":0.36,"forge":0.36,"cooldown":0.04}],"trade02":["尋龍點穴","s",{"mine":0.36,"gather":0.24,"find":1}],"trade03":["神農遺術","x",{"garden":0.21,"grow":0.24,"pillXw":0.09}],"trade04":["鬼斧神工","x",{"forge":0.27,"field":0.15}],"trade05":["妙手回春","x",{"heal":0.21,"pillXw":0.18}],"trade06":["馭火入微","x",{"alchemy":0.27,"skill":0.06}],"trade07":["聽爐辨丹","t",{"alchemy":0.189,"cooldown":0.0405}],"trade08":["百草圖記","t",{"garden":0.162,"gather":0.1215}],"trade09":["相玉識礦","t",{"mine":0.216,"find":0.81}],"trade10":["接枝換根","t",{"grow":0.216,"garden":0.081}],"trade11":["符墨生花","t",{"area":0.0945,"shield":0.0945}],"trade12":["金石篆刻","t",{"forge":0.189,"penetration":0.054}],"trade13":["經卷校讎","t",{"teaching":0.189,"study":0.0675}],"trade14":["辨風觀雲","t",{"gather":0.1485,"move":0.0675}],"trade15":["陶鼎匠心","d",{"alchemy":0.108,"forge":0.108}],"trade16":["伐木巧手","d",{"field":0.168,"attack":0.036}],"trade17":["洞察石理","d",{"mine":0.144,"field":0.072}],"trade18":["園圃巧匠","d",{"garden":0.156,"grow":0.072}],"trade19":["識毒辨草","d",{"pillXw":0.156,"debuffDurationReduce":0.072}],"trade20":["炭火行家","d",{"forge":0.132,"alchemy":0.072}],"trade21":["踏勘山川","d",{"gather":0.096,"field":0.12}],"trade22":["馴鶴傳書","d",{"teaching":0.108,"move":0.06}],"trade23":["精打細算","d",{"tripYield":0.144,"tutor":0.048}],"trade24":["妙筆傳神","d",{"teaching":0.132,"hit":0.048}],"trade25":["護脈金針","d",{"heal":0.096,"debuffDurationReduce":0.084}],"trade26":["撿漏好手","d",{"find":1,"tripYield":0.048}],"trade27":["靈蠶飼養","x",{"field":0.088,"grow":0.077}],"trade28":["採蜜識花","x",{"gather":0.066,"garden":0.077}],"trade29":["調香安神","x",{"alchemy":0.088,"controlResist":0.066}],"trade30":["皮甲縫製","x",{"forge":0.088,"shield":0.055}],"trade31":["古籍修補","x",{"teaching":0.099,"pupil":0.055}],"trade32":["泉眼灌田","x",{"garden":0.11,"qiRegen":0.055}],"trade33":["石粉煉色","x",{"mine":0.077,"forge":0.077}],"trade34":["巧手分株","x",{"grow":0.121,"garden":0.044}],"trade35":["水路行商","x",{"tripYield":0.099,"gather":0.055}],"trade36":["曬藥巧手","h",{"garden":0.07,"pillXw":0.04}],"trade37":["看火童功","h",{"alchemy":0.07,"qiRegen":0.03}],"trade38":["石料分揀","h",{"mine":0.08,"hit":0.02}],"trade39":["劈柴老手","h",{"field":0.09,"atk":0.01}],"trade40":["抄書小楷","h",{"teaching":0.07,"hit":0.03}],"bond01":["謫仙遺夢","s",{"cultivate":0.22,"study":0.2,"insight":0.8}],"bond02":["萬卷認主","s",{"teaching":0.32,"pupil":0.24,"tutor":0.2}],"bond03":["劍仙留痕","x",{"attack":0.135,"penetration":0.09}],"bond04":["青鸞伴行","x",{"move":0.135,"find":1}],"bond05":["丹聖餘香","x",{"alchemy":0.21,"pillXw":0.24}],"bond06":["老龜授息","x",{"qi":0.135,"qiRegen":0.18}],"bond07":["月下聽琴","t",{"heal":0.1215,"controlResist":0.108}],"bond08":["赤狐贈果","t",{"pillXw":0.189,"find":1}],"bond09":["仙翁問路","t",{"insight":0.648,"pupil":0.135}],"bond10":["古井照心","t",{"debuffDurationReduce":0.135,"cultivate":0.108}],"bond11":["山魈贈木","t",{"field":0.2025,"forge":0.108}],"bond12":["白鹿銜芝","t",{"gather":0.1215,"grow":0.162}],"bond13":["雨師借傘","d",{"shield":0.108,"garden":0.084}],"bond14":["蝶引幽徑","d",{"find":0.84,"evade":0.036}],"bond15":["童子傳訣","d",{"pupil":0.12,"cooldown":0.036}],"bond16":["夜宿仙窟","d",{"insight":0.432,"cultivate":0.06}],"bond17":["拾得殘譜","d",{"study":0.108,"attack":0.048}],"bond18":["神廟求籤","d",{"escape":0.384,"insight":0.336}],"bond19":["古鐘洗念","d",{"controlResist":0.108,"debuffDurationReduce":0.072}],"bond20":["靈猿教步","d",{"move":0.084,"movingDr":0.06}],"bond21":["魚腹藏書","d",{"teaching":0.096,"gather":0.084}],"bond22":["山泉煮茶","x",{"qiRegen":0.077,"pupil":0.066}],"bond23":["石壁留方","x",{"heal":0.066,"alchemy":0.066}],"bond24":["靈雀啄石","x",{"mine":0.099,"find":0.396}],"bond25":["殘符護身","x",{"shield":0.077,"escape":0.176}],"bond26":["雲遊僧點化","x",{"pupil":0.088,"receivedHeal":0.066}],"bond27":["渡口觀潮","x",{"area":0.055,"insight":0.264}],"bond28":["石棋未終","x",{"study":0.077,"crit":0.022}],"bond29":["松下聽風","h",{"qiRegen":0.05,"cultivate":0.03}],"bond30":["偶拾靈種","h",{"grow":0.08,"find":0.24}],"bond31":["道旁焚香","h",{"controlResist":0.04,"tutor":0.03}],"bond32":["螢火照書","h",{"study":0.05,"teaching":0.04}]};

  /* ───────────── 純邏輯（可在 node 測試） ───────────── */
  var Logic = {};
  Logic.gradeIdx = function (g) { var i = GRADES.indexOf(g); return i < 0 ? 1 : i; };
  Logic.aptOf = function (p) {
    if (typeof p.apt === 'number') return p.apt;
    var e = p.epithets || [];
    var keys = Array.isArray(e) ? e : Object.keys(e);
    if (keys.indexOf('a_90') >= 0) return 90;
    if (keys.indexOf('a_75') >= 0) return 75;
    if (keys.indexOf('a_60') >= 0) return 60;
    return 45;
  };
  Logic.powerEst = function (p) {
    if (typeof p.power === 'number') return p.power;
    var m = GRADE_MUL[p.grade] || GRADE_MUL.xuan, r = Math.max(1, p.realm || 1);
    return Math.round(1000 * m[0] * Math.pow(1.1 * m[1], r - 1)); // 【待驗證】估算
  };
  // 身分：掌門／親傳／真傳／內門
  Logic.identityOf = function (p) {
    if (p.hero) return '掌門';
    return IDENTITY_NAME[p.identity] || IDENTITY_NAME[p.rank] || IDENTITY_NAME[p.status] || '內門';
  };
  Logic.mentorIdOf = function (p) { return p.mentor || p.mentorId || p.masterId || p.master || p.teacherId || null; };
  Logic.isPersonal = function (p) { return p.identity === 'personal' || !!Logic.mentorIdOf(p); };
  // 天賦：p.talents 是詞綴 id 陣列。把同一人的同類效果相加（表內數值已含品級倍率）
  Logic.talentIds = function (p) {
    var t = p.talents || p.talent || p.traits || p.affixes || p.innate;
    if (!t) return [];
    if (Array.isArray(t)) return t.map(function (x) { return typeof x === 'string' ? x : (x && (x.id || x.key)); }).filter(Boolean);
    if (typeof t === 'object') return Object.keys(t).filter(function (k) { return t[k]; });
    return [];
  };
  Logic.talentFx = function (p) {
    var fx = {}, lim = { find: 1, escape: 1, gather: .3, tripYield: .3 };
    Logic.talentIds(p).forEach(function (id) {
      var t = TALENTS[id]; if (!t) return;
      var e = t[2];
      for (var k in e) fx[k] = (fx[k] || 0) + e[k];
    });
    for (var k2 in lim) if (fx[k2] > lim[k2]) fx[k2] = lim[k2];
    return fx;
  };
  Logic.fx = function (p, keys) { var f = Logic.talentFx(p), s = 0; keys.forEach(function (k) { s += f[k] || 0; }); return s; };
  Logic.pct = function (v) { return (v > 0 ? '+' : '') + Math.round(v * 1000) / 10 + '%'; };
  // 排名表用：列出效果最大的幾條天賦（名稱＋主要效果）
  Logic.talentText = function (p, n) {
    var ids = Logic.talentIds(p);
    var rows = ids.map(function (id) {
      var t = TALENTS[id]; if (!t) return null;
      var best = null;
      for (var k in t[2]) if (best === null || Math.abs(t[2][k]) > Math.abs(t[2][best])) best = k;
      return { name: t[0], k: best, v: best ? t[2][best] : 0 };
    }).filter(Boolean).sort(function (a, b) { return Math.abs(b.v) - Math.abs(a.v); });
    return rows.slice(0, n || 3).map(function (r) { return r.name + (r.k ? '(' + (EFF_SHORT[r.k] || r.k) + Logic.pct(r.v) + ')' : ''); }).join('、');
  };
  Logic.score = function (p, w) {
    w = w || DEFAULTS.w;
    var f = Logic.talentFx(p), tg = 0;
    ['shen', 'xian', 'tian'].forEach(function (g, i) { });
    Logic.talentIds(p).forEach(function (id) { var t = TALENTS[id]; if (t) tg = Math.max(tg, { h: 0, x: 1, d: 2, t: 3, s: 5, i: 4 }[t[1]] || 0); });
    return Logic.aptOf(p) * w.apt + Logic.gradeIdx(p.grade) * w.grade + tg * w.talent +
      (p.realm || 1) * w.realm + (p.xwPerHour || 0) * w.xwh;
  };
  Logic.available = function (p, now) {
    return !p.hero && !p.busy && !p.away && !(p.hurtUntil > now);
  };
  Logic.rank = function (home, w) {
    return (home.named || []).map(function (p) { return { p: p, s: Logic.score(p, w) }; })
      .sort(function (a, b) { return b.s - a.s; });
  };
  Logic.teamSet = function (home) {
    var m = {};
    (home.teams || []).forEach(function (t) { (t.named || []).forEach(function (id) { m[id] = t.id; }); });
    return m;
  };
  // 親傳要留在師父身邊：師父不在宗內（外出）時，親傳不派駐、不編隊【規則：師徒同地修煉加快】
  Logic.mentorAway = function (home, p) {
    if (!Logic.isPersonal(p)) return false;
    var mid = Logic.mentorIdOf(p); if (!mid) return false;
    var m = (home.named || []).filter(function (x) { return x.id === mid; })[0];
    if (!m) return false;
    return !!(m.away || m.busy);
  };
  Logic.hallLevel = function (home) {
    var h = (home.buildings || []).filter(function (b) { return b.kind === 'hall'; })[0];
    return h ? (h.lvl || 1) : 1;
  };
  Logic.seats = function (post, hallLvl) {
    return SEATS[post].filter(function (l) { return hallLvl >= l; }).length;
  };
  function byKeys(list, keys, w, cfg) {
    return list.map(function (p) { return { p: p, t: Logic.fx(p, keys), s: Logic.score(p, w) }; })
      .sort(function (a, b) { return (b.t - a.t) || (b.s - a.s); });
  }
  // 執事只能駐守一處：看單項最高產量天賦，不加總三項。長老：教徒/傳功為主，研習/修煉減半，不計隨師（那是親傳自己的）
  Logic.officeTalent = function (p, post) {
    var f = Logic.talentFx(p);
    if (post === 'deacon') return Math.max(f.mine || 0, f.field || 0, f.garden || 0);
    return (f.tutor || 0) + (f.teaching || 0) + 0.5 * (f.study || 0) + 0.5 * (f.cultivate || 0);
  };
  function byOffice(list, post, w) {
    return list.map(function (p) { return { p: p, t: Logic.officeTalent(p, post), s: Logic.score(p, w) }; })
      .sort(function (a, b) { return (b.t - a.t) || (b.s - a.s); });
  }
  // 職務：執事看產量天賦（靈石礦／採材場／藥圃），長老看修煉／教學類天賦；同分比資質分數。只補空席
  Logic.planOffices = function (home, cfg, now) {
    var out = [], lvl = Logic.hallLevel(home);
    var taken = {}, inTeam = Logic.teamSet(home);
    (home.named || []).forEach(function (p) { if (p.post) taken[p.id] = p.post; });
    var order = ['deacon', 'elder'];
    order.forEach(function (post) {
      var cap = Logic.seats(post, lvl);
      var cur = (home.named || []).filter(function (p) { return p.post === post; });
      var ok = function (p) {
        return !taken[p.id] && !inTeam[p.id] && Logic.available(p, now) && (post !== 'elder' || (p.realm || 1) >= ELDER_REALM);
      };
      var keys = post === 'deacon' ? ['mine', 'field', 'garden'] : ['cultivate', 'tutor', 'pupil', 'teaching', 'study'];
      var label = post === 'deacon' ? '單項最高產量天賦 ' : '教徒傳功天賦 ';
      var cands = byOffice((home.named || []).filter(ok), post, cfg.w);
      var free = cap - cur.length;
      while (free > 0 && cands.length) {
        var c = cands.shift(); taken[c.p.id] = post; free--;
        out.push({ type: 'appoint', args: { id: c.p.id, post: post, hall: null },
          why: '補任' + POST_NAME[post] + '：' + c.p.name + '（' + label + Logic.pct(c.t) + '，資質 ' + Logic.aptOf(c.p) + '，' + Logic.identityOf(c.p) + '）' });
      }
      if (cfg.officeReplace && cands.length) {
        var hasPupil = {};
        (home.named || []).forEach(function (p) { var mid = Logic.mentorIdOf(p); if (mid) hasPupil[mid] = 1; });
        var low = byOffice(cur.filter(function (p) { return Logic.available(p, now) && !(post === 'elder' && hasPupil[p.id]); }), post, cfg.w).pop();
        var best = cands[0];
        if (low && best && (best.t > low.t + 0.05 || (Math.abs(best.t - low.t) <= 0.05 && low.s < best.s * 0.85))) {
          out.push({ type: 'appoint', args: { id: low.p.id, post: null, hall: null }, why: '卸任' + POST_NAME[post] + '：' + low.p.name });
          out.push({ type: 'appoint', args: { id: best.p.id, post: post, hall: null }, why: '改任' + POST_NAME[post] + '：' + best.p.name + '（' + label + Logic.pct(best.t) + '）' });
        }
      }
    });
    return out;
  };
  // 派駐：每種建築挑「該建築天賦」最高的閒置內門；已有內門駐守的建築，若閒置者天賦明顯較好（多 5% 以上）才換人（開關）
  Logic.realmBonus = function (p) { return Math.min(0.30, 0.03 + 0.01 * Math.max(0, (p.realm || 1) - 1)); };
  Logic.stationBonus = function (p, keys) { return Logic.fx(p, keys) + Logic.realmBonus(p) + ((p.post === 'elder' || p.post === 'deacon') ? 0.05 : 0); };
  Logic.BUILD_KEYS = { mine: ['mine'], field: ['field'], garden: ['garden'], library: ['teaching'], alchemy: ['alchemy'], forge: ['forge'] };
  Logic.BUILD_LABEL = { mine: '靈石礦天賦 ', field: '採材場天賦 ', garden: '藥圃天賦 ', library: '傳功天賦 ', alchemy: '煉丹天賦 ', forge: '煉器天賦 ' };
  Logic.planJobs = function (home, cfg, now) {
    var out = [], site = (home.site && home.site.id) || 'home';
    var bs = (home.buildings || []).filter(function (b) { return STAFFABLE[b.kind] && !b.doneAt; });
    var inTeam = Logic.teamSet(home);
    var namedAt = {}, bestAt = {};
    (home.named || []).forEach(function (p) {
      if (!p.job) return;
      namedAt[p.job] = (namedAt[p.job] || 0) + 1;
      bs.forEach(function (b) { if ('b:' + b.id === p.job) { var v = Logic.stationBonus(p, Logic.BUILD_KEYS[b.kind]); if (!bestAt[p.job] || v > bestAt[p.job].v) bestAt[p.job] = { v: v, p: p }; } });
    });
    var idle = (home.named || []).filter(function (p) {
      return !p.job && !inTeam[p.id] && Logic.available(p, now) && (p.at || 'home') === site && !Logic.mentorAway(home, p);
    });
    var spare = Math.max(0, idle.length - (cfg.jobKeepIdle || 0));
    var used = {};
    // 逐棟派（同類多棟各派一人，駐守加成取該棟最高一人）；全域貪婪：先派加成最高的組合
    var pairs = [];
    bs.forEach(function (b) {
      if (namedAt['b:' + b.id]) return;
      if ((b.staff || 0) + (b.autoStaff || 0) >= MAX_STAFF) return;
      idle.forEach(function (p) { pairs.push({ b: b, p: p, t: Logic.stationBonus(p, Logic.BUILD_KEYS[b.kind]), raw: Logic.fx(p, Logic.BUILD_KEYS[b.kind]) }); });
    });
    pairs.sort(function (a, b2) { return (b2.t - a.t) || (cfg.jobOrder.indexOf(a.b.kind) - cfg.jobOrder.indexOf(b2.b.kind)); });
    var filled = {};
    pairs.forEach(function (c) {
      if (spare <= 0 || used[c.p.id] || filled[c.b.id]) return;
      used[c.p.id] = 1; filled[c.b.id] = 1; spare--;
      out.push({ type: 'namedJob', args: { id: c.p.id, job: 'b:' + c.b.id },
        why: '派駐' + STAFFABLE[c.b.kind] + '：' + c.p.name + '（' + Logic.BUILD_LABEL[c.b.kind] + Logic.pct(c.raw) + '，含境界/職務總加成約 ' + Logic.pct(c.t) + '，' + (REALM_NAME[(c.p.realm || 1) - 1] || '') + '）' });
    });
    if (cfg.jobReplace) {
      bs.forEach(function (b) {
        var cur = bestAt['b:' + b.id]; if (!cur || spare <= 0) return;
        var ks = Logic.BUILD_KEYS[b.kind];
        var c = idle.filter(function (p) { return !used[p.id]; }).map(function (p) { return { p: p, t: Logic.stationBonus(p, ks) }; })
          .sort(function (a, b2) { return b2.t - a.t; })[0];
        if (c && c.t > cur.v + 0.05 && Logic.available(cur.p, now)) {
          used[c.p.id] = 1; spare--;
          out.push({ type: 'namedJob', args: { id: cur.p.id, job: null }, why: STAFFABLE[b.kind] + '換下：' + cur.p.name + '（總加成約 ' + Logic.pct(cur.v) + '）' });
          out.push({ type: 'namedJob', args: { id: c.p.id, job: 'b:' + b.id }, why: STAFFABLE[b.kind] + '換上：' + c.p.name + '（總加成約 ' + Logic.pct(c.t) + '）' });
        }
      });
    }
    return out;
  };
  // 分隊建議：只考慮未編隊、可用的內門；戰力估算＋外出天賦（採集、歷練收成、戰鬥）；同大系 3 人、師徒同隊
  var COMBAT_KEYS = ['atk', 'attack', 'skill', 'def', 'hp', 'qi', 'crit', 'penetration', 'evade', 'dr', 'eliteOutput', 'hit'];
  Logic.teamTalent = function (p) {
    var f = Logic.talentFx(p), c = 0;
    COMBAT_KEYS.forEach(function (k) { c += f[k] || 0; });
    return { combat: c, gather: (f.gather || 0) + (f.tripYield || 0) + 0.05 * (f.find || 0), escape: f.escape || 0 };
  };
  Logic.teamPoolInfo = function (home, now) {
    var inTeam = Logic.teamSet(home), info = { total: 0, pool: 0, inTeam: 0, job: 0, away: 0, hero: 0 };
    (home.named || []).forEach(function (p) {
      info.total++;
      if (p.hero) info.hero++;
      else if (inTeam[p.id]) info.inTeam++;
      else if (p.job) info.job++;
      else if (!Logic.available(p, now) || Logic.mentorAway(home, p)) info.away++;
      else info.pool++;
    });
    return info;
  };
  Logic.suggestTeams = function (home, cfg, now) {
    var inTeam = Logic.teamSet(home);
    var pool = (home.named || []).filter(function (p) { return Logic.available(p, now) && !inTeam[p.id] && !p.job && !Logic.mentorAway(home, p); })
      .map(function (p) {
        var tt = Logic.teamTalent(p);
        var pw = Logic.powerEst(p) * (1 + tt.combat);
        return { p: p, pw: pw, tt: tt, rank: pw * (1 + 0.5 * tt.gather) };
      }).sort(function (a, b) { return b.rank - a.rank; });
    var size = Math.max(1, cfg.teamSize | 0), n = Math.floor(pool.length / size), teams = [];
    if (!n) return [];
    for (var i = 0; i < n; i++) teams.push([]);
    var used = {};
    // 先把師徒放同一隊
    pool.forEach(function (x) {
      if (used[x.p.id] || !Logic.mentorIdOf(x.p)) return;
      var m = pool.filter(function (y) { return y.p.id === Logic.mentorIdOf(x.p) && !used[y.p.id]; })[0];
      if (!m) return;
      for (var t = 0; t < n; t++) if (!teams[t].length) { teams[t].push(m, x); used[m.p.id] = used[x.p.id] = 1; break; }
    });
    if (cfg.kinBonus) {
      var byRace = {};
      pool.forEach(function (x) { if (!used[x.p.id]) (byRace[x.p.race || '?'] = byRace[x.p.race || '?'] || []).push(x); });
      Object.keys(byRace).forEach(function (r) {
        var list = byRace[r];
        for (var t = 0; t < n && list.length >= 3; t++) {
          if (teams[t].length) continue;
          list.splice(0, Math.min(size, list.length)).forEach(function (x) { used[x.p.id] = 1; teams[t].push(x); });
        }
      });
    }
    var rest = pool.filter(function (x) { return !used[x.p.id]; });
    var dir = 1, ti = 0;
    rest.forEach(function (x) {
      var guard = 0;
      while (teams[ti].length >= size && guard++ < n * 2) { ti += dir; if (ti >= n) { ti = n - 1; dir = -1; } if (ti < 0) { ti = 0; dir = 1; } }
      if (teams[ti].length < size) teams[ti].push(x);
      ti += dir; if (ti >= n) { ti = n - 1; dir = -1; } if (ti < 0) { ti = 0; dir = 1; }
    });
    var outerWant = Math.max(0, cfg.formOuter | 0);
    var outerInTeams = (home.teams || []).reduce(function (a, t) {
      var u = t.unnamed;
      if (typeof u === 'number') return a + u;
      if (u && typeof u === 'object') return a + Object.keys(u).reduce(function (x, k) { return x + (typeof u[k] === 'number' ? u[k] : 0); }, 0);
      return a;
    }, 0);
    var outerAvail = home.headcount && typeof home.headcount.unnamed === 'number' ? Math.max(0, home.headcount.unnamed - outerInTeams) : null;
    var outerLeft = outerAvail;
    return teams.filter(function (t) { return t.length; }).map(function (t) {
      var outer = outerWant;
      if (outerLeft != null) { outer = Math.min(outer, outerLeft); outerLeft -= outer; }
      var g = 0, c = 0;
      t.forEach(function (x) { g = Math.max(g, x.tt.gather); c += x.tt.combat; });
      var races = {}; t.forEach(function (x) { races[x.p.race] = (races[x.p.race] || 0) + 1; });
      var kin = Object.keys(races).some(function (r) { return races[r] >= 3; });
      return { ids: t.map(function (x) { return x.p.id; }), names: t.map(function (x) { return x.p.name; }), outer: outer,
        power: Math.round(t.reduce(function (a, x) { return a + x.pw; }, 0)),
        note: '內門 ' + t.length + ' 人＋外門 ' + outer + ' 人' + (outerWant > outer ? '（外門可用約 ' + outerAvail + ' 人，不夠照設定帶）' : '') + '；外出天賦 採集/歷練最高 ' + Logic.pct(g) + '，戰鬥天賦合計 ' + Logic.pct(c) + (kin ? '，同大系3人加成' : '') };
    });
  };

  /* ── 自動派隊（採集） ── */
  Logic.teamReady = function (t) {
    // 遊戲認定可再出發：phase 為 idle 或 wait，或採集中的 stay；交易中不可
    return !!t && !t.tradeId && (t.phase === 'idle' || t.phase === 'wait' || (t.mode === 'gather' && (t.phase === 'gather' || t.phase === 'stay')));
  };
  Logic.teamHurt = function (home, t, now) {
    var ids = t.named || [];
    return (home.named || []).some(function (p) { return ids.indexOf(p.id) >= 0 && p.hurtUntil > now; });
  };
  // 記住每隊上次採集的地點
  Logic.rememberTargets = function (home, memo) {
    (home.teams || []).forEach(function (t) {
      if (t.target && typeof t.target.x === 'number' && (t.mode === 'gather' || t.phase === 'gather')) {
        memo[t.id] = { region: t.region || t.target.region || (home.home && home.home.region), x: t.target.x, y: t.target.y };
      }
    });
    return memo;
  };
  Logic.planDispatch = function (home, cfg, now, memo) {
    var out = [], notes = [];
    var busyTiles = {};
    (home.teams || []).forEach(function (t) {
      if (t.phase !== 'idle' && t.target && typeof t.target.x === 'number') busyTiles[(t.region || '') + ',' + t.target.x + ',' + t.target.y] = 1;
    });
    (home.teams || []).forEach(function (t) {
      if (t.phase !== 'idle') return;               // 只派在宗內待命的隊（野外待命的不動）
      if (t.mode === 'recruit') return;             // 招募隊不改派採集，避免打亂招募節奏
      if (!Logic.teamReady(t)) return;
      if (Logic.teamHurt(home, t, now)) { notes.push('隊伍 ' + (t.name || t.id) + ' 有重傷弟子，不派'); return; }
      var tgt = memo[t.id];
      if (!tgt && cfg.dispatchTarget && typeof cfg.dispatchTarget.x === 'number') tgt = cfg.dispatchTarget;
      if (!tgt) { notes.push('隊伍 ' + (t.name || t.id) + ' 沒有記錄過採集地點，請先手動派它採集一次，或在面板填採集座標'); return; }
      var key = (tgt.region || '') + ',' + tgt.x + ',' + tgt.y;
      if (busyTiles[key]) { notes.push('隊伍 ' + (t.name || t.id) + ' 的採集地 ' + tgt.x + ',' + tgt.y + ' 已被佔，這輪不派'); return; }
      busyTiles[key] = 1;
      out.push({ type: 'march', args: { teamId: t.id, from: t.from || 'home', region: tgt.region, x: tgt.x, y: tgt.y, mode: 'gather' },
        why: '派隊採集：' + (t.name || t.id) + ' → ' + tgt.x + ',' + tgt.y });
    });
    return { plan: out, notes: notes };
  };

  /* ── 塞滿外門 ── */
  Logic.OUTER_COST = { stone: 30, mat: 10, herb: 10 }; // 凡胎外門每人
  Logic.resources = function (home) {
    var r = home.res || {}, s = home.stock || {}, o = {};
    ['stone', 'mat', 'herb'].forEach(function (k) { o[k] = (r[k] != null ? r[k] : s[k]) || 0; });
    return o;
  };
  Logic.planRecruitOuter = function (home, cfg) {
    var notes = [];
    var room = home.outerRoom;
    if (room == null && home.capacity && home.headcount) room = Math.max(0, home.capacity.unnamed - home.headcount.unnamed);
    if (!(room > 0)) return { plan: [], notes: ['外門床位已滿或讀不到空位'] };
    var site = home.nearSettle;
    if (Array.isArray(site)) site = site[0];
    if (!site || site.x == null) return { plan: [], notes: ['讀不到附近聚落位置（nearSettle）'] };
    var inflight = (home.teams || []).filter(function (t) { return t.mode === 'recruit' && t.phase !== 'idle'; })
      .reduce(function (a, t) { return a + (t.count || t.recruitCount || 0); }, 0);
    if (inflight) { room -= inflight; notes.push('已有招募隊在途 ' + inflight + ' 人，先扣掉'); if (!(room > 0)) return { plan: [], notes: notes }; }
    var res = Logic.resources(home);
    var n = room;
    ['stone', 'mat', 'herb'].forEach(function (k) {
      var floor = Math.max(cfg.reserve[k] || 0, res[k] * (cfg.reservePct || 0));
      var can = Math.floor((res[k] - floor) / Logic.OUTER_COST[k]);
      n = Math.min(n, can);
    });
    var trips = home.outerTrips;
    var tripMax = 0;
    if (typeof trips === 'number') tripMax = trips;
    else if (trips) { var sk = site.kind || site.type; tripMax = (sk && trips[sk]) || Math.min.apply(null, ['village','town','city'].map(function(k){return trips[k]||Infinity;})); if (!isFinite(tripMax)) tripMax = 0; }
    if (tripMax > 0) n = Math.min(n, tripMax * Math.max(1, cfg.recruitTeams | 0 || 1));
    n = Math.min(n, cfg.recruitPerRound || 20);
    if (n < 1) return { plan: [], notes: ['資源扣掉保留量後不夠再招外門（靈石 ' + Math.floor(res.stone) + '／仙材 ' + Math.floor(res.mat) + '／靈藥 ' + Math.floor(res.herb) + '）'] };
    var idleTeams = (home.teams || []).filter(function (t) { return t.phase === 'idle' && Logic.teamReady(t); })
      .sort(function (a, b) {
        var score = function (t) { return (t.mode === 'recruit' ? 0 : 2) + ((t.named && t.named.length) ? 1 : 0); };
        return score(a) - score(b);
      }); // 優先招募隊，其次全外門隊，最後才用有內門的隊
    var maxTeams = Math.max(1, cfg.recruitTeams | 0 || 1);
    var plan = [], left = n;
    for (var ti = 0; ti < maxTeams && left > 0; ti++) {
      var cnt = Math.min(left, tripMax > 0 ? tripMax : left);
      var args = { from: 'home', x: site.x, y: site.y, region: site.region || (home.home && home.home.region), mode: 'recruit', count: cnt, manual: false };
      if (idleTeams[ti]) args.teamId = idleTeams[ti].id;
      else if (ti === 0) { args.n = Math.min(cfg.recruitEscort || 5, 50); args.named = []; args.fleet = {}; }
      else break;
      plan.push({ type: 'march', args: args, why: '外門招募 ' + cnt + ' 人 → 聚落 ' + site.x + ',' + site.y + '（花費 靈石' + 30 * cnt + ' 仙材' + 10 * cnt + ' 靈藥' + 10 * cnt + '）' });
      left -= cnt;
    }
    return { plan: plan, notes: notes };
  };

  Logic.planCouncil = function (home) {
    var list = (home.council && home.council.list) || [];
    if (!list.length) return [];
    var ev = list[0], opts = ev.opts || [];
    if (!opts.length) return [];
    var res = Logic.resources(home);
    var scored = opts.map(function (o, i) {
      var v = (o.xw || 0) * 0.5;
      ['stone','mat','herb'].forEach(function (k) {
        var d = (o.res && o.res[k]) || 0;
        var w = res[k] < 3000 ? 2 : 1; // 缺的資源權重加倍，靈石常缺
        v += d * w;
      });
      if (o.boon) v += 300;
      return { i: i, v: v, o: o };
    }).sort(function (a, b) { return b.v - a.v; });
    var best = scored[0];
    var desc = function (o) {
      var parts = [];
      ['stone','mat','herb'].forEach(function (k) { var d = (o.res && o.res[k]) || 0; if (d) parts.push(({stone:'靈石',mat:'仙材',herb:'靈藥'})[k] + (d > 0 ? '+' : '') + d); });
      if (o.xw) parts.push('修為+' + o.xw);
      if (o.boon) parts.push('增益 ' + o.boon);
      return parts.join('、') || '無得失';
    };
    return [{ type: 'councilDecide', args: { id: ev.id, pick: best.i },
      why: '議事裁決：選第 ' + (best.i + 1) + ' 案（' + desc(best.o) + '）' }];
  };
  Logic.planTower = function (home, cfg, view, state, nowMs) {
    var floor = (home.tower && home.tower.floor) || 0;
    var battles = (view && view.battles) || home.battles || [];
    if (battles.some(function (b) { return b && b.kind === 'tower'; })) return { plan: [], notes: ['鎮妖塔：挑戰中（已破 ' + floor + ' 層），等打完'] };
    state = state || {};
    if (state.stoppedFloor === floor + 1) return { plan: [], notes: ['鎮妖塔：第 ' + (floor + 1) + ' 層上次沒打過，已停下不硬打（已破 ' + floor + ' 層）；變強後把自動爬塔關掉再打開可重試'] };
    if (state.targetFloor === floor + 1 && state.at && nowMs - state.at > 60000) {
      return { plan: [], notes: ['鎮妖塔：第 ' + (floor + 1) + ' 層沒打過，已停下不硬打（已破 ' + floor + ' 層）'], stop: floor + 1 };
    }
    var inTeam = {};
    (home.teams || []).forEach(function (t) { (t.named || []).forEach(function (id) { inTeam[id] = 1; }); });
    var elig = (home.named || []).filter(function (p) {
      return !p.busy && !p.away && !inTeam[p.id] && !(p.hurtUntil && p.hurtUntil > nowMs) && (!p.at || p.at === 'home' || (home.home && p.at === home.home.region));
    }).sort(function (a, b) { return Logic.powerEst(b) - Logic.powerEst(a); });
    var pick = elig.slice(0, Math.max(1, cfg.towerInner || 12));
    var idle = Array.isArray(home.idle) ? home.idle.reduce(function (a, x) { return a + (typeof x === 'number' ? x : 0); }, 0) : Logic.outerIdle(home).idle;
    var n = Math.max(0, Math.min(cfg.towerOuter || 0, idle || 0));
    if (!pick.length && !n) return { plan: [], notes: ['鎮妖塔：沒有可派的內門/閒置外門（已破 ' + floor + ' 層）'] };
    return { plan: [{ type: 'trialStart', args: { kind: 'tower', n: n, named: pick.map(function (p) { return p.id; }), mode: 'auto', stage: null, waitForScene: false },
      why: '鎮妖塔：挑戰第 ' + (floor + 1) + ' 層（內門 ' + pick.length + ' 人＋外門 ' + n + ' 人）' }], notes: [], target: floor + 1 };
  };
  Logic.planOpening = function (home, cfg, view, nowMs) {
    var battles = (view && view.battles) || home.battles || [];
    if (battles.some(function (b) { return b && b.kind === 'tower'; })) return { plan: [], notes: ['開山試煉：挑戰中，等打完'] };
    var avail = (home.opening && home.opening.available) || [];
    var cleared = (home.tower && home.tower.cleared) || [];
    var stage = null;
    for (var i = 0; i < avail.length; i++) if (cleared.indexOf(avail[i]) < 0) { stage = avail[i]; break; }
    if (!stage) return { plan: [], notes: cleared.length >= 19 ? ['開山試煉：19 關全通'] : [] };
    var inTeam = {};
    (home.teams || []).forEach(function (t) { (t.named || []).forEach(function (id) { inTeam[id] = 1; }); });
    var elig = (home.named || []).filter(function (p) { return !p.busy && !p.away && !inTeam[p.id] && !(p.hurtUntil && p.hurtUntil > nowMs); })
      .sort(function (a, b) { return Logic.powerEst(b) - Logic.powerEst(a); });
    var pick = elig.slice(0, Math.max(1, cfg.towerInner || 12));
    var idle = Array.isArray(home.idle) ? home.idle.reduce(function (a, x) { return a + (typeof x === 'number' ? x : 0); }, 0) : Logic.outerIdle(home).idle;
    var n = Math.max(0, Math.min(cfg.towerOuter || 0, idle || 0));
    if (!pick.length && !n) return { plan: [], notes: ['開山試煉：沒有可派的人'] };
    return { plan: [{ type: 'trialStart', args: { kind: 'tower', n: n, named: pick.map(function (p) { return p.id; }), mode: 'auto', stage: stage, waitForScene: false },
      why: '開山試煉：挑戰 ' + stage + '（內門 ' + pick.length + ' 人＋外門 ' + n + ' 人）' }], notes: [] };
  };
  Logic.planBuild = function (home, cfg) {
    var bs = home.buildings || [];
    var hall = bs.filter(function (b) { return b.kind === 'hall'; })[0];
    if (!hall) return { plan: [], notes: [] };
    var hallTarget = (hall.plans && hall.plans.length && hall.plans[hall.plans.length - 1].to) || (hall.up && hall.up.to) || hall.lvl;
    var res = Logic.resources(home);
    var keep = cfg.reserve || {};
    var prio = { mine: 1, field: 2, garden: 3, quarters: 4, library: 5, alchemy: 6, forge: 7 };
    var targetOf = function (b) { return (b.plans && b.plans.length && b.plans[b.plans.length - 1].to) || (b.up && b.up.to) || b.lvl; };
    var cand = bs.filter(function (b) {
      if (b.kind === 'hall') return false;
      return targetOf(b) < hallTarget && prio[b.kind];
    }).sort(function (a, b) { return (targetOf(a) - targetOf(b)) || (prio[a.kind] - prio[b.kind]); });
    if (cand.length && res.stone > (keep.stone || 0) + 2000) {
      var queued = bs.reduce(function (a, b) { return a + ((b.up ? 1 : 0) + ((b.plans && b.plans.length) || 0)); }, 0);
      var slots = Math.max(0, 9 - queued);
      var plan = cand.slice(0, slots).map(function (b) { return { type: 'upgrade', args: { b: b.id }, why: '升級建築 ' + b.kind + ' ' + targetOf(b) + '→' + (targetOf(b) + 1) + '（跟隨主殿 ' + hallTarget + ' 級）' }; });
      return { plan: plan, notes: queued ? ['營造佇列已有 ' + queued + ' 項'] : [] };
    }
    var allCapped = bs.every(function (b) { if (b.kind === 'hall' || !prio[b.kind]) return true; var t = (b.plans && b.plans.length && b.plans[b.plans.length - 1].to) || (b.up && b.up.to) || b.lvl; return t >= hallTarget; });
    if (allCapped && res.stone > (keep.stone || 0) + 10000) {
      return { plan: [{ type: 'upgrade', args: { b: hall.id }, why: '升級主殿 ' + hall.lvl + '→' + (hall.lvl + 1) + '' }], notes: [] };
    }
    return { plan: [], notes: [] };
  };
  Logic.planTech = function (home, cfg) {
    var lib = (home.buildings || []).filter(function (b) { return b.kind === 'library'; })[0];
    if (!lib) return { plan: [], notes: [] };
    var tech = home.tech || {};
    var jobs = home.researchJobs || [];
    var busyIds = {}; jobs.forEach(function (j) { busyIds[j.id] = 1; });
    var slots = Math.max(0, 9 - jobs.length);
    var order = [];
    var branches = ['ys', 'yz', 'zw', 'cg', 'xx', 'gj', 'zz', 'ww'];
    for (var tier = 0; tier < 3; tier++) for (var item = 1; item <= 10; item++) branches.forEach(function (br) { order.push(br + item + '_' + tier); });
    ['open:build2','open:lab2','open:team1','open:training','open:build3','open:lab3','open:team2','open:market','open:village','open:build4','open:lab4','open:team3','open:guard','open:town','open:build5','open:lab5','open:team4','open:city','open:camp','open:node','open:team5','open:domain','open:team6','open:palace','open:team7','open:team8','open:team9','open:team10'].forEach(function (o, i) { order.splice(i * 8, 0, o); });
    ['sword','mage','martial','alchemy','artifact','talisman','array','summon','music','demon'].forEach(function (w, i) { order.splice(40 + i * 16, 0, 'wan:' + w + ':2'); order.splice(120 + i * 16, 0, 'wan:' + w + ':3'); });
    var prevOf = function (id) {
      var m = id.match(/^([a-z]{2})(\d+)_(\d)$/); if (m) return +m[3] > 0 ? m[1] + m[2] + '_' + (+m[3] - 1) : null;
      var w = id.match(/^wan:([a-z]+):3$/); if (w) return 'wan:' + w[1] + ':2';
      var chains = [['open:build2','open:build3','open:build4','open:build5'],['open:lab2','open:lab3','open:lab4','open:lab5'],['open:village','open:town','open:city'],['open:node','open:domain','open:palace'],['open:team1','open:team2','open:team3','open:team4','open:team5','open:team6','open:team7','open:team8','open:team9','open:team10']];
      for (var ci = 0; ci < chains.length; ci++) { var ix = chains[ci].indexOf(id); if (ix > 0) return chains[ci][ix - 1]; }
      return null;
    };
    var gateOf = function (id) {
      var m = id.match(/^[a-z]{2}(\d+)_(\d)$/); if (m) return 2 * (+m[1]) - 1 + (+m[2]);
      var openGate = { 'open:build2':1,'open:lab2':1,'open:training':1,'open:village':1,'open:market':2,'open:team1':2,'open:build3':3,'open:lab3':3,'open:guard':3,'open:town':3,'open:team2':4,'open:camp':4,'open:node':4,'open:city':5,'open:team3':5,'open:build4':6,'open:lab4':6,'open:team4':6,'open:domain':7,'open:team5':8,'open:build5':10,'open:lab5':10,'open:palace':10,'open:team6':10,'open:team7':12,'open:team8':14,'open:team9':16,'open:team10':18 };
      if (openGate[id]) return openGate[id];
      if (/^wan:[a-z]+:2$/.test(id)) return 1;
      if (/^wan:[a-z]+:3$/.test(id)) return 5;
      return 1;
    };
    var plan = [];
    for (var i = 0; i < order.length && plan.length < slots; i++) {
      var pv = prevOf(order[i]);
      if (!tech[order[i]] && !busyIds[order[i]] && gateOf(order[i]) <= lib.lvl && (!pv || tech[pv] || busyIds[pv])) plan.push({ type: 'research', args: { b: lib.id, id: order[i] }, why: '研究科技 ' + order[i] });
    }
    return { plan: plan, notes: jobs.length ? ['科技研究中：' + jobs.map(function (j) { return j.id; }).join('、')] : [] };
  };
  Logic.planBreak = function (home, cfg) {
    var plan = [], notes = [];
    var res = Logic.resources(home);
    var room = home.outerRoom || 0;
    // 止血優先：外門逐境關閉排最前且標 urgent，不被每輪指令上限擠掉（v1.4.5）
    var ab = home.autoBreak || {};
    for (var r = 1; r <= 19; r++) {
      var on = !!(ab[r] || ab[String(r)]);
      if (!cfg.breakOuterOn && on) plan.push({ type: 'setAutoBreak', args: { r: r, on: false }, urgent: true, why: '關閉外門自動突破（' + (REALM_NAME[r - 1] || r) + '境）止血' });
    }
    var stoneMin = cfg.breakStoneMin != null ? cfg.breakStoneMin : 10000;
    var stoneShort = res.stone < stoneMin || (room > 0 && res.stone < room * 30);
    if (stoneShort) {
      notes.push('自動突破止血：靈石 ' + Math.floor(res.stone) + ' 低於門檻 ' + stoneMin + (room > 0 ? '（外門還差 ' + room + ' 人）' : '') + '，內門自動突破關閉中，先採石');
      var burning = (home.named || []).filter(function (p) { return p.autoBreak === true; });
      if (burning.length) plan.push({ type: 'namedAutoBreak', args: { ids: burning.map(function (p) { return p.id; }), on: false, withLocked: true }, urgent: true, why: '關閉內門自動突破 ' + burning.length + ' 人（靈石不足止血）' });
    } else if (cfg.breakOn) {
      var off = (home.named || []).filter(function (p) { return p.autoBreak === false && Logic.aptOf(p) >= (cfg.breakAptMin || 0); });
      if (off.length) plan.push({ type: 'namedAutoBreak', args: { ids: off.map(function (p) { return p.id; }), on: true, withLocked: true }, why: '開啟內門自動突破 ' + off.length + ' 人（資質' + (cfg.breakAptMin || 0) + '以上）' });
    }
    if (cfg.breakOuterOn && !stoneShort) {
      for (var r2 = 1; r2 <= 19; r2++) {
        if (!(ab[r2] || ab[String(r2)])) plan.push({ type: 'setAutoBreak', args: { r: r2, on: true }, why: '開啟外門自動突破（' + (REALM_NAME[r2 - 1] || r2) + '境）' });
      }
    }
    var wait = (home.named || []).filter(function (p) { return p.realm === 12 && !p.ascended && (p.xw || 0) >= 21000; });
    if (wait.length) notes.push('待飛升：' + wait.map(function (p) { return p.name; }).join('、') + '（渡劫圓滿，飛升要人工應戰，敗了燒石28800/材14400/藥14400，腳本不自動打）');
    return { plan: plan, notes: notes };
  };
  Logic.talentValue = function (id) {
    var t = TALENTS[id]; if (!t) return 0;
    var v = { h: 0, x: 10, d: 20, t: 30, i: 40, s: 50 }[t[1]] || 0;
    for (var k in t[2]) v += Math.abs(t[2][k]) * (k === 'insight' || k === 'find' || k === 'escape' ? 2 : 20);
    return v;
  };
  Logic.planRebirth = function (home, cfg) {
    var plan = [], notes = [];
    (home.named || []).forEach(function (p) {
      if (plan.length >= 4) return;
      var ids = Logic.talentIds(p);
      var slots = Math.min(ids.length, (p.lives || 0) + 1);
      if (slots > 0) {
        var best = ids.slice().sort(function (a, b) { return Logic.talentValue(b) - Logic.talentValue(a); }).slice(0, slots).sort();
        var cur = (p.talentLocks || []).slice().sort();
        if (best.join(',') !== cur.join(',')) plan.push({ type: 'setTalentLocks', args: { id: p.id, life: p.lives || 0, locks: best }, why: '預選鎖定天賦：' + p.name + ' 鎖 ' + best.map(function (id) { return TALENTS[id] ? TALENTS[id][0] : id; }).join('、') });
      }
      if (plan.length < 4 && Logic.aptOf(p) >= (cfg.rebirthApt || 60) && p.autoTok === false)
        plan.push({ type: 'setAutoToken', args: { id: p.id, on: true }, why: '開啟自動用輪迴令：' + p.name + '（資質 ' + Logic.aptOf(p) + '）' });
    });
    var sp = (home.spirits || []).length, lg = (home.legacies || []).length;
    if (sp || lg) notes.push('輪迴：真靈待尋回 ' + sp + '、傳承包待分配 ' + lg + '（接回耗令，腳本不自動，人工確認）');
    return { plan: plan, notes: notes };
  };
  Logic.planDismiss = function (home, cfg, nowMs) {
    var keep = { shen: 1, xian: 1, tian: 1, di: 1 };
    var low = (home.named || []).filter(function (p) {
      return !p.hero && !keep[p.grade] && !p.busy && !p.away && !p.cfgLock;
    });
    if (!low.length) return { plan: [], notes: [] };
    return { plan: [{ type: 'batch', args: { op: 'dismiss', ids: low.map(function (p) { return p.id; }) },
      why: '遣散低品內門 ' + low.length + ' 人（只留神仙天地）：' + low.map(function (p) { return p.name + '(' + (GRADE_NAME[p.grade] || p.grade) + Logic.aptOf(p) + ')'; }).join('、') }], notes: [] };
  };
  Logic.outerIdle = function (home) {
    var total = home.headcount ? home.headcount.unnamed : 0;
    var staff = (home.buildings || []).reduce(function (a, b) { return a + (b.staff || 0); }, 0);
    var inTeams = (home.teams || []).reduce(function (a, t) {
      var u = t.unnamed;
      if (typeof u === 'number') return a + u;
      if (u && typeof u === 'object') return a + Object.keys(u).reduce(function (x, k) { return x + (typeof u[k] === 'number' ? u[k] : 0); }, 0);
      return a;
    }, 0);
    return { total: total, staff: staff, inTeams: inTeams, idle: Math.max(0, total - staff - inTeams) };
  };
  Logic.planCraft = function (home, cfg, now) {
    var out = [];
    var idleOuter = Logic.outerIdle(home).idle;
    // 招募優先：外門未滿且靈藥還不夠招滿（每人靈藥 10）時，丹房只設主理/人手，不自動續煉搶靈藥。
    var room = home.outerRoom;
    if (room == null && home.capacity && home.headcount) room = Math.max(0, home.capacity.unnamed - home.headcount.unnamed);
    var herb = Logic.resources(home).herb;
    var alchemyQueueOk = !(room > 0 && herb <= room * Logic.OUTER_COST.herb);
    var kinds = { alchemy: ['alchemy', '丹房'], forge: ['forge', '煉器坊'] };
    var usedMgr = {};
    (home.buildings || []).forEach(function (b) {
      var info = kinds[b.kind];
      if (!info || !b.lines) return;
      b.lines.forEach(function (line, i) {
        var mgr = line.mgr;
        if (!mgr) {
          var cands = (home.named || []).filter(function (p) {
            return Logic.available(p, now) && !usedMgr[p.id];
          }).map(function (p) { return { p: p, t: Logic.fx(p, [info[0]]) }; })
            .sort(function (a, b2) { return b2.t - a.t; });
          if (cands.length && cands[0].t > 0) mgr = cands[0].p.id;
        }
        if (!mgr) return;
        usedMgr[mgr] = 1;
        var wantStaff = Math.max(0, cfg.lineStaff | 0 || 5);
        var staff = Math.min(wantStaff, (line.n || 0) + idleOuter);
        if (mgr !== line.mgr || staff !== (line.n || 0)) {
          idleOuter -= Math.max(0, staff - (line.n || 0));
          out.push({ type: 'setLine', args: { b: b.id, i: i, mgr: mgr, n: staff },
            why: info[1] + '第 ' + (i + 1) + ' 線設主理＋人手 ' + staff + ' 人' });
        }
        if (b.kind === 'alchemy' && alchemyQueueOk && !(line.q && line.q.length)) {
          var stock = home.stock || {};
          var need = null;
          var realms = {};
          (home.named || []).forEach(function (p) { if (p.realm >= 5) realms[p.realm] = (realms[p.realm] || 0) + 1; });
          var rs = Object.keys(realms).map(Number).sort(function (a, b2) { return b2 - a; });
          for (var ri = 0; ri < rs.length && !need; ri++) {
            var r = rs[ri], per = r <= 7 ? 1 : r <= 10 ? 2 : r <= 13 ? 3 : r <= 16 ? 4 : 5;
            var wantBreak = realms[r] * per;
            if ((stock['outer:' + r] || 0) < wantBreak) need = { item: 'outer:' + r, qty: Math.min(100, wantBreak - (stock['outer:' + r] || 0)), label: '突破丹（' + r + '境）' };
            else if ((stock['g_wound' + r] || 0) < realms[r] * 2) need = { item: 'g_wound' + r, qty: realms[r] * 2 - (stock['g_wound' + r] || 0), label: '重傷療傷丹（' + r + '境）' };
          }
          if (!need) need = { item: 'g_xw', qty: Math.max(1, cfg.craftQty | 0 || 5), label: '修煉丹' };
          out.push({ type: 'queueJob', args: { b: b.id, i: i, job: { t: 'mass', item: need.item, qty: need.qty } },
            why: '丹房第 ' + (i + 1) + ' 線開爐：' + need.label + ' ×' + need.qty });
        }
      });
    });
    return out;
  };
  // 煉器制式裝（v1.4.24）：只產內門穿得上的 g_weapon/g_robe/g_charm（w/a/f 武裝是外門的，內門穿不上，不產）。
  // 品級跟境界走（段門檻 1/5/8/10/14 境），武器＞法衣＞護符，精製裝 e: 視為足夠不覆蓋。
  // 獨立開關預設關；下單前算最壞消耗（地區倍率保守乘入），扣掉庫存與佇列未產出量，資源低於保留線不下單。
  Logic.planForge = function (home, cfg, now) {
    var out = [], notes = [];
    var COST = { 1: [5, 30], 2: [125, 750], 3: [320, 1920], 4: [500, 3000], 5: [980, 5880] }; // [stone, mat]/件
    var SLOTS = [['weapon', 'g_weapon', '武器'], ['robe', 'g_robe', '法衣'], ['charm', 'g_charm', '護符']];
    function segOf(realm) { return realm >= 14 ? 5 : realm >= 10 ? 4 : realm >= 8 ? 3 : realm >= 5 ? 2 : 1; }
    function itemOf(base, seg) { return seg > 1 ? base + seg : base; }
    var mains = (home.named || []).filter(function (p) { return p.hero || Logic.aptOf(p) >= (cfg.forgeApt | 0 || 60); })
      .sort(function (a, b) { return Logic.aptOf(b) - Logic.aptOf(a); })
      .slice(0, Math.max(1, cfg.forgeTop | 0 || 30));
    if (!mains.length) return { plan: out, notes: notes };
    var stock = {};
    var rawStock = home.stock || {};
    Object.keys(rawStock).forEach(function (k) { stock[k] = rawStock[k] || 0; });
    var queued = {};
    (home.buildings || []).forEach(function (b) {
      if (b.kind !== 'forge' || !b.lines) return;
      b.lines.forEach(function (line) {
        (line.q || []).forEach(function (job) {
          var it = job.out || job.item;
          if (it) queued[it] = (queued[it] || 0) + Math.max(0, (job.qty || 0) - (job.done || 0));
        });
      });
    });
    var gaps = []; // {p, slot, item, seg, slotIdx}
    mains.forEach(function (p) {
      var seg = segOf(p.realm || 1), eq = p.eq || {};
      SLOTS.forEach(function (s, si) {
        var cur = eq[s[0]];
        if (cur) {
          if (String(cur).indexOf('e:') === 0 || String(cur).indexOf(':immortal') >= 0) return; // 精製/仙界版足夠
          var m = String(cur).match(/(\d+)$/), curSeg = m ? +m[1] : 1;
          if (String(cur).indexOf(s[1]) === 0 && curSeg >= seg) return;
        }
        gaps.push({ p: p, slot: s[0], item: itemOf(s[1], seg), seg: seg, slotIdx: si, label: s[2] });
      });
    });
    if (!gaps.length) return { plan: out, notes: notes };
    gaps.sort(function (a, b) { return a.slotIdx - b.slotIdx || b.seg - a.seg || Logic.aptOf(b.p) - Logic.aptOf(a.p); });
    // 先穿庫存現成的（busy/away 不能換裝，跳過）
    gaps.forEach(function (g) {
      if (out.length >= 6) return;
      if (g.p.busy || g.p.away) return;
      if ((stock[g.item] || 0) > 0) {
        stock[g.item]--;
        g.filled = true;
        out.push({ type: 'equip', args: { id: g.p.id, key: g.item },
          why: '穿制式' + g.label + '給 ' + g.p.name + '（' + g.seg + '段）' });
      }
    });
    // 缺口彙總：需求 − 庫存 − 佇列未產出
    var need = {};
    gaps.forEach(function (g) { if (!g.filled) need[g.item] = (need[g.item] || 0) + 1; });
    var jobs = Object.keys(need).map(function (item) {
      var g = gaps.filter(function (x) { return x.item === item; })[0];
      return { item: item, seg: g.seg, slotIdx: g.slotIdx, label: g.label,
        qty: need[item] - (stock[item] || 0) - (queued[item] || 0) };
    }).filter(function (j) { return j.qty > 0; })
      .sort(function (a, b) { return a.slotIdx - b.slotIdx || b.seg - a.seg; });
    if (!jobs.length) return { plan: out, notes: notes };
    var res = Logic.resources(home);
    var reserve = cfg.reserve || { stone: 5000, mat: 5000 };
    var region = home.home && home.home.region;
    var mult = region === 'immortal' ? 9 : region === 'nether' ? 3 : 1; // 守門保守估，實際扣費以伺服器為準
    var scarce = res.stone < (reserve.stone || 0) * 2 || res.mat < (reserve.mat || 0) * 2;
    var availStone = res.stone - (reserve.stone || 0), availMat = res.mat - (reserve.mat || 0);
    var forgeB = (home.buildings || []).filter(function (b) { return b.kind === 'forge' && b.lines; })[0];
    if (!forgeB) { notes.push('煉器：還沒蓋煉器坊，制式裝缺口先記著'); return { plan: out, notes: notes }; }
    forgeB.lines.forEach(function (line, i) {
      if (!jobs.length) return;
      if (line.q && line.q.length) return; // 一線一批，不預扣鎖死資源
      if (!line.mgr && !cfg.craftOn) {
        var cands = (home.named || []).filter(function (p) { return Logic.available(p, now); })
          .map(function (p) { return { p: p, t: Logic.fx(p, ['forge']) }; })
          .sort(function (a, b) { return b.t - a.t; });
        if (cands.length && cands[0].t > 0) {
          out.push({ type: 'setLine', args: { b: forgeB.id, i: i, mgr: cands[0].p.id, n: Math.max(1, cfg.lineStaff | 0 || 5) },
            why: '煉器坊第 ' + (i + 1) + ' 線設主理＋人手' });
        }
      }
      var job = null;
      for (var ji = 0; ji < jobs.length; ji++) {
        if (scarce && jobs[ji].slotIdx > 0) continue; // 材料缺只做武器
        job = jobs.splice(ji, 1)[0];
        break;
      }
      if (!job) return;
      var cs = COST[job.seg][0] * mult, cm = COST[job.seg][1] * mult;
      var qty = Math.min(job.qty, Math.floor(availStone / cs), Math.floor(availMat / cm));
      if (qty <= 0) { notes.push('煉器：資源在保留線下，' + job.seg + '段' + job.label + '先不開爐'); return; }
      availStone -= qty * cs; availMat -= qty * cm;
      out.push({ type: 'queueJob', args: { b: forgeB.id, i: i, job: { t: 'mass', item: job.item, qty: qty } },
        why: '煉器坊第 ' + (i + 1) + ' 線開爐：' + job.seg + '段制式' + job.label + ' ×' + qty + '（估耗石' + qty * cs + '／材' + qty * cm + '）' });
    });
    return { plan: out, notes: notes };
  };
  Logic.exploreTarget = function (home, cfg) {
    var region = home.home && home.home.region;
    var map = home.explored && home.explored[region];
    if (!map || !home.home) return null;
    var hx = home.home.x, hy = home.home.y, best = null;
    var busy = {};
    (home.teams || []).forEach(function (t) { if (t.target) busy[t.target.x + ',' + t.target.y] = 1; });
    Object.keys(map).forEach(function (ys) {
      var y = +ys, arr = map[ys] || [];
      for (var i = 0; i + 1 < arr.length; i += 2) {
        [[arr[i] - 1, -1], [arr[i + 1] + 1, 1]].forEach(function (pair) {
          var x = pair[0] + pair[1] * Math.max(0, (cfg.exploreDepth|0 || 10) - 1); // 往未知方向深入，沿途照亮
          var row = map[y] || [], known = false;
          for (var j = 0; j + 1 < row.length; j += 2) if (x >= row[j] && x <= row[j + 1]) known = true;
          if (known) return; // 目標落在已知區就跳過
          var d = Math.abs(x - hx) + Math.abs(y - hy);
          if (d > (cfg.exploreRange || 40)) return;
          if (busy[x + ',' + y]) return;
          if (cfg._bad && cfg._bad[x + ',' + y]) return;
          if (cfg._used && cfg._used[x + ',' + y]) return; // 本輪已派的目標不重複選
          if (!best || d < best.d) best = { x: x, y: y, d: d, region: region };
        });
      }
    });
    return best;
  };
  Logic.planExplore = function (home, cfg) {
    var want = Math.max(1, cfg.exploreTeams|0 || 1);
    var busy = (home.teams || []).filter(function (t) { return t.mode === 'explore' && t.phase !== 'idle'; }).length;
    var out = [], notes = [];
    var used = {};
    (home.teams || []).forEach(function (t) { if (t.target) used[t.target.x + ',' + t.target.y] = 1; });
    for (var n = busy; n < want; n++) {
      var cfg2 = {}; for (var k in cfg) cfg2[k] = cfg[k];
      cfg2.exploreRange = (cfg.exploreRange|0 || 40) + n * 15;
      cfg2._used = used;
      var tgt = Logic.exploreTarget(home, cfg2);
      if (!tgt && (cfg.exploreDepth|0) > 1) { cfg2.exploreDepth = 1; tgt = Logic.exploreTarget(home, cfg2); }
      if (!tgt) { notes.push('探索沒排滿：範圍 ' + (cfg.exploreRange || 40) + ' 格、深入 ' + (cfg.exploreDepth|0 || 10) + ' 格內找不到更多未知目標（退回邊緣一格也沒有）'); break; }
      used[tgt.x + ',' + tgt.y] = 1;
      var team = (home.teams || []).filter(function (t) {
        return t.phase === 'idle' && Logic.teamReady(t) && t.mode !== 'recruit' && !(t.named && t.named.length) && !used[t.id];
      })[0];
      if (team) used[team.id] = 1;
      else if (!notes.length) {
        var teams = home.teams || [], idleN = teams.filter(function (t) { return t.phase === 'idle'; }).length;
        notes.push('探索：共 ' + teams.length + ' 隊、閒置 ' + idleN + ' 隊，但沒有閒置的全外門隊（閒置隊若有內門或在招募就不借），改臨時編 1 個外門去');
      }
      var args = team ? { teamId: team.id } : { n: 1 };
      args.gate = null; args.from = 'home'; args.x = tgt.x; args.y = tgt.y;
      args.region = tgt.region; args.mode = 'explore'; args.named = []; args.fleet = {}; args.arrive = 'back';
      out.push({ type: 'march', args: args,
        why: '派隊探索 → ' + tgt.x + ',' + tgt.y + '（距宗門 ' + tgt.d + ' 格）' });
    }
    if (!out.length && busy >= want) notes.push('探索：已有 ' + busy + ' 隊在探索，達到同時探索 ' + want + ' 隊，這輪不加派');
    return { plan: out, notes: notes };
  };
  Logic.pendingRank = function (home) {
    return (home.pending || []).filter(function (p) { return !p.gone; }).map(function (p) {
      return { p: p, s: (p.apt || 0) + Logic.gradeIdx(p.grade) * 8 };
    }).sort(function (a, b) { return b.s - a.s; });
  };
  Logic.seasonScore = function (p) { var tg = 0; Logic.talentIds(p).forEach(function (id) { var t = TALENTS[id]; if (t) tg = Math.max(tg, { h: 0, x: 1, d: 2, t: 3, s: 5, i: 4 }[t[1]] || 0); }); return Logic.aptOf(p) + Logic.gradeIdx(p.grade) * 8 + tg * 5; };
  Logic.seasonRank = function (home) { return (home.named || []).filter(function(p){return !p.hero;}).map(function (p) { return { p: p, s: Logic.seasonScore(p) }; }).sort(function (a, b) { return b.s - a.s; }); };
  // 欄位診斷：只輸出欄位名/型別/少量範例，不含帳密或憑證
  Logic.diagnose = function (home, extra) {
    function shape(v, d) {
      if (v == null) return String(v);
      if (Array.isArray(v)) return 'array[' + v.length + ']' + (v.length && d < 2 ? ' 例:' + shape(v[0], d + 1) : '');
      if (typeof v === 'object') { var ks = Object.keys(v); return '{' + ks.slice(0, 80).join(',') + (ks.length > 80 ? ',…' : '') + '}'; }
      return typeof v + ':' + String(v).slice(0, 40);
    }
    var L = ['問長生宗門欄位診斷 v1.4.24（無帳密）'];
    L.push('home 欄位: ' + shape(home, 0));
    ['nearSettle','outerRoom','outerTrips','res','stock','headcount','capacity','teamLimit','site','home'].forEach(function (k) { L.push(k + ' = ' + shape(home[k], 0) + (home[k] && typeof home[k] === 'object' ? ' ' + JSON.stringify(home[k]).slice(0, 200) : '')); });
    var named = home.named || [];
    L.push('named 人數 ' + named.length);
    if (named[0]) L.push('named[0] 欄位: ' + shape(named[0], 0));
    var counts = {};
    named.forEach(function (p) { var idv = p.identity || p.rank || p.status || '(無)'; counts[idv] = (counts[idv] || 0) + 1; });
    L.push('identity 值分布: ' + JSON.stringify(counts));
    L.push('有 mentor/mentorId/masterId 者: ' + named.filter(function(p){return Logic.mentorIdOf(p);}).map(function(p){return p.name+'->'+Logic.mentorIdOf(p);}).slice(0,10).join('、'));
    named.slice(0, 3).forEach(function (p) { L.push(p.name + ' talents=' + JSON.stringify(p.talents || p.talent || p.traits || p.affixes || null).slice(0, 200) + ' 解析出 ' + Logic.talentIds(p).length + ' 條，表內認得 ' + Logic.talentIds(p).filter(function(id){return TALENTS[id];}).length + ' 條'); });
    L.push('teams 共 ' + (home.teams || []).length + ' 隊');
    (home.teams || []).forEach(function (t, i) { L.push('team[' + i + '] id=' + t.id + ' phase=' + t.phase + ' mode=' + t.mode + ' named=' + ((t.named || []).length) + ' unnamed=' + JSON.stringify(t.unnamed) + ' target=' + JSON.stringify(t.target || null)); });
    if ((home.teams || [])[0]) L.push('team[0] 欄位: ' + shape(home.teams[0], 0));
    (home.buildings || []).slice(0, 12).forEach(function (b) { L.push('building kind=' + b.kind + ' lvl=' + b.lvl + ' staff=' + b.staff + ' autoStaff=' + JSON.stringify(b.autoStaff) + ' autoMax=' + JSON.stringify(b.autoMax) + ' 欄位:' + shape(b, 0) + (b.lines ? ' lines完整=' + JSON.stringify(b.lines).slice(0, 1500) : '')); });
    ['pending','reports','auto','cand','gacha','tower','market','trades','captives','spirits','legacies','flags','population','taxCarts','camps','outings','subjects','vassal','defense','season','seasonKeep','honors','tech','practice','contest','boons','accounts','shop','journey','plaza','mirror','passages','batchLast','kills','cultMin','gifted','welcomed','ransoms','lost','gone','deco','halls','jade','items'].forEach(function (k) {
      if (home[k] != null) L.push(k + ' = ' + shape(home[k], 1).slice(0, 500));
    });
    // 重點系統給完整內容（截 3000 字），不是只有形狀
    ['council','daily','weekly','letterClaims','wounded','explored'].forEach(function (k) {
      if (home[k] != null) L.push(k + ' 完整 = ' + JSON.stringify(home[k]).slice(0, 3000));
    });
    if (extra) L.push('view/store 欄位: ' + shape(extra, 1).slice(0, 2000));
    return L.join('\n');
  };
  if (typeof module !== 'undefined'  && module.exports) { module.exports = { Logic: Logic, DEFAULTS: DEFAULTS, TALENTS: TALENTS }; return; }

  /* ───────────── 瀏覽器端 ───────────── */
  var w = root;
  var KEY = 'wcsAuto.v2';
  var cfg = (function () {
    try {
      var s = JSON.parse(w.localStorage.getItem(KEY) || '{}'); var o = JSON.parse(JSON.stringify(DEFAULTS));
      for (var k in s) { if (k === 'w' || k === 'reserve') { for (var q in s[k]) o[k][q] = s[k][q]; } else o[k] = s[k]; }
      return o;
    } catch (e) { return JSON.parse(JSON.stringify(DEFAULTS)); }
  })();
  function save() { try { w.localStorage.setItem(KEY, JSON.stringify(cfg)); } catch (e) { /* 略過 */ } }
  var memo = {};
  try { memo = JSON.parse(w.localStorage.getItem('wcsAuto.targets') || '{}'); } catch (e) { memo = {}; }
  var log = [];
  var cmdLog = [];
  try { cmdLog = JSON.parse(w.localStorage.getItem('wcsAuto.cmdlog') || '[]'); } catch (e) { cmdLog = []; }
  function note(t) { log.unshift(new Date().toLocaleTimeString() + ' ' + t); log.length = Math.min(log.length, 50); render(); }
  function rnd(a, b) { return a + Math.random() * (b - a); }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  /* 借用遊戲的連線 */
  var sock = null, lastView = null, pending = {};
  function adopt(ws) {
    if (!ws || sock === ws) return;
    sock = ws;
    ws.addEventListener('message', function (ev) {
      var m; try { m = JSON.parse(ev.data); } catch (e) { return; }
      if (m.t === 'state' && m.view) lastView = m.view;
      else if (m.t === 'ack' && pending[m.id]) { pending[m.id](m); delete pending[m.id]; }
    });
  }
  var OrigWS = w.WebSocket;
  if (OrigWS) {
    var origSend = OrigWS.prototype.send;
    OrigWS.prototype.send = function (d) {
      adopt(this);
      try {
        var m = JSON.parse(d);
        if (m && m.t === 'cmd' && m.cmd) {
          cmdLog.push({ at: new Date().toISOString(), type: m.cmd.type, args: m.cmd.args });
          cmdLog = cmdLog.slice(-30);
          w.localStorage.setItem('wcsAuto.cmdlog', JSON.stringify(cmdLog));
        }
      } catch (e) { /* 略過 */ }
      return origSend.call(this, d);
    };
    var Wrapped = function (url, proto) { var ws = proto === undefined ? new OrigWS(url) : new OrigWS(url, proto); adopt(ws); return ws; };
    Wrapped.prototype = OrigWS.prototype;
    ['CONNECTING', 'OPEN', 'CLOSING', 'CLOSED'].forEach(function (k) { Wrapped[k] = OrigWS[k]; });
    try { w.WebSocket = Wrapped; } catch (e) { /* 略過 */ }
  }
  function sendCmd(type, args) {
    return new Promise(function (resolve) {
      if (!sock || sock.readyState !== 1) return resolve({ ok: false, error: '尚未連線' });
      var id = (w.crypto && w.crypto.randomUUID) ? w.crypto.randomUUID() : String(Date.now()) + Math.random();
      var t = setTimeout(function () { delete pending[id]; resolve({ ok: false, error: '逾時' }); }, 25000);
      pending[id] = function (m) { clearTimeout(t); resolve(m); };
      sock.send(JSON.stringify({ t: 'cmd', id: id, cmd: { type: type, args: args } }));
    });
  }

  var store = null;
  async function findStore() {
    if (store) return store;
    var links = [].slice.call(document.querySelectorAll('link[rel=modulepreload]')).map(function (l) { return l.href; });
    for (var i = 0; i < links.length; i++) {
      try {
        var mod = await import(links[i]);
        for (var k in mod) {
          var v = mod[k];
          if (v && typeof v === 'object' && 'recvAt' in v && 'home' in v && 'view' in v) { store = v; return store; }
        }
      } catch (e) { /* 略過 */ }
    }
    return null;
  }
  function home() { return (store && store.home) || lastView; }
  function now() { var h = home(); return (h && h.at) || Date.now(); }

  /* 每輪 */
  var running = false, lastPlan = [], fullPlan = [], teamPlan = [], planNotes = [];
  async function round() {
    if (running) return; running = true;
    try {
      await findStore();
      var h = home();
      if (!h || !h.named) { note('還沒讀到宗門資料'); return; }
      Logic.rememberTargets(h, memo);
      try { w.localStorage.setItem('wcsAuto.targets', JSON.stringify(memo)); } catch (e) { /* 略過 */ }
      var plan = []; planNotes = [];
      if (cfg.officeOn) plan = plan.concat(Logic.planOffices(h, cfg, now()));
      if (cfg.jobOn) plan = plan.concat(Logic.planJobs(h, cfg, now()));
      if (cfg.autoFormOn && teamPlan.length === 0) {
        var sug = Logic.suggestTeams(h, cfg, now());
        var teamsNow = (h.teams || []).length, limit = h.teamLimit || cfg.teamLimitGuess;
        if (sug.length && teamsNow < limit) plan.push({ type: 'teamForm', args: { n: sug[0].outer || 0, named: sug[0].ids, from: 'home', fleet: {}, manual: false }, why: '自動編隊：' + sug[0].names.join('、') + '＋外門 ' + (sug[0].outer || 0) + ' 人' });
      }
      if (cfg.dispatchOn) { var d = Logic.planDispatch(h, cfg, now(), memo); plan = plan.concat(d.plan); planNotes = planNotes.concat(d.notes); }
      if (cfg.recruitOuterOn) { var rr = Logic.planRecruitOuter(h, cfg); plan = plan.concat(rr.plan); planNotes = planNotes.concat(rr.notes); }
      if (cfg.councilOn) plan = plan.concat(Logic.planCouncil(h));
      if (cfg.craftOn) plan = plan.concat(Logic.planCraft(h, cfg, Date.now()));
      if (cfg.forgeOn) { var fg = Logic.planForge(h, cfg, Date.now()); plan = plan.concat(fg.plan); planNotes = planNotes.concat(fg.notes); }
      if (cfg.exploreOn) {
        var bad = {};
        try { bad = JSON.parse(w.localStorage.getItem('wcsAuto.badTiles') || '{}'); } catch (e) {}
        cfg._bad = bad;
        var ex = Logic.planExplore(h, cfg); plan = plan.concat(ex.plan); planNotes = planNotes.concat(ex.notes);
      }
      if (cfg.openingOn) { var op = Logic.planOpening(h, cfg, (store && store.view) || lastView, Date.now()); plan = plan.concat(op.plan); planNotes = planNotes.concat(op.notes); }
      if (cfg.towerOn && !plan.some(function (c) { return c.type === 'trialStart'; })) {
        var tstate = {};
        try { tstate = JSON.parse(w.localStorage.getItem('wcsAuto.tower') || '{}'); } catch (e) {}
        var tw = Logic.planTower(h, cfg, (store && store.view) || lastView, tstate, Date.now());
        plan = plan.concat(tw.plan); planNotes = planNotes.concat(tw.notes);
        if (tw.stop) { try { w.localStorage.setItem('wcsAuto.tower', JSON.stringify({ stoppedFloor: tw.stop })); } catch (e) {} }
        cfg._towerTarget = tw.target || null;
      }
      if (cfg.breakOn || cfg.breakOuterOn !== undefined) { var bk = Logic.planBreak(h, cfg); plan = plan.concat(bk.plan); planNotes = planNotes.concat(bk.notes); }
      if (cfg.rebirthOn) { var rb = Logic.planRebirth(h, cfg); plan = plan.concat(rb.plan); planNotes = planNotes.concat(rb.notes); }
      if (cfg.buildOn) { var bd = Logic.planBuild(h, cfg); plan = plan.concat(bd.plan); planNotes = planNotes.concat(bd.notes); }
      if (cfg.techOn) { var tc = Logic.planTech(h, cfg); plan = plan.concat(tc.plan); planNotes = planNotes.concat(tc.notes); }
      if (cfg.dismissOn) { var dm = Logic.planDismiss(h, cfg, Date.now()); plan = plan.concat(dm.plan); planNotes = planNotes.concat(dm.notes); }
      teamPlan = cfg.teamSuggest ? Logic.suggestTeams(h, cfg, now()) : [];
      var urgentCmds = plan.filter(function (c) { return c.urgent; });
      var rest = plan.filter(function (c) { return !c.urgent; });
      var pri = rest.filter(function (c) { return c.type === 'research' || c.type === 'upgrade' || (c.type === 'queueJob' && /煉器/.test(c.why || '')); });
      var others = rest.filter(function (c) { return pri.indexOf(c) < 0; });
      lastPlan = urgentCmds.concat(pri.slice(0, 30)).concat(others.slice(0, Math.max(0, 30 - Math.min(30, pri.length))));
      var exCmd = plan.filter(function (c) { return c.type === 'march' && c.args && c.args.mode === 'explore'; })[0];
      if (exCmd && lastPlan.indexOf(exCmd) < 0 && lastPlan.length > urgentCmds.length) lastPlan[lastPlan.length - 1] = exCmd; // 探索不被每輪上限擠掉
      fullPlan = plan; render();
      for (var i = 0; i < lastPlan.length; i++) {
        var c = lastPlan[i];
        if (cfg.dryRun) { note('〔試跑〕' + c.why); continue; }
        var r = await sendCmd(c.type, c.args);
        note((r.ok ? '✔ ' : '✘ ') + c.why + (r.ok ? '' : '（' + (r.error || '失敗') + '）'));
        if (r.ok && c.type === 'trialStart') { try { w.localStorage.setItem('wcsAuto.tower', JSON.stringify({ targetFloor: cfg._towerTarget, at: Date.now() })); } catch (e) {} }
        if (!r.ok) {
          if (c.type === 'march' && c.args && c.args.mode === 'explore') {
            try {
              var bad2 = JSON.parse(w.localStorage.getItem('wcsAuto.badTiles') || '{}');
              bad2[c.args.x + ',' + c.args.y] = 1;
              w.localStorage.setItem('wcsAuto.badTiles', JSON.stringify(bad2));
              note('座標 ' + c.args.x + ',' + c.args.y + ' 已記黑名單，之後跳過');
            } catch (e) {}
          }
          // v1.4.24: one failure does not block the rest of the round
        }
        await sleep(rnd(cfg.cmdGapMin, cfg.cmdGapMax));
      }
    } catch (e) { note('出錯：' + (e && e.message)); }
    finally { running = false; }
  }
  async function formSuggestedTeam(i) {
    var t = teamPlan[i]; if (!t) return;
    if (!w.confirm('照建議編成新隊：' + t.names.join('、') + '＋外門 ' + (t.outer || 0) + ' 人？')) return;
    var r = await sendCmd('teamForm', { n: t.outer || 0, named: t.ids, from: 'home', fleet: {}, manual: false });
    note((r.ok ? '✔ 已編隊：' : '✘ 編隊失敗：') + t.names.join('、') + (r.ok ? '' : '（' + (r.error || '') + '）'));
  }
  function loop() { round(); setTimeout(loop, rnd(cfg.intervalMin, cfg.intervalMax) * 1000); }

  /* ───────────── 面板 ───────────── */
  var box = null;
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function tog(k, label) { return '<label style="display:block"><input type="checkbox" data-k="' + k + '"' + (cfg[k] ? ' checked' : '') + '> ' + label + '</label>'; }
  function num(path, val, width) { return '<input data-p="' + path + '" type="number" value="' + val + '" style="width:' + (width || '4.5em') + '">'; }
  function render() {
    if (!box) return;
    var h = home(), rows = '';
    var nameOf = {};
    if (h && h.named) h.named.forEach(function (p) { nameOf[p.id] = p.name; });
    if (h && h.named && cfg.rankOn) {
      var inTeam = Logic.teamSet(h);
      Logic.rank(h, cfg.w).slice(0, 60).forEach(function (x, i) {
        var p = x.p;
        var ident = Logic.identityOf(p) + (Logic.mentorIdOf(p) && nameOf[Logic.mentorIdOf(p)] ? '（師：' + nameOf[Logic.mentorIdOf(p)] + '）' : '');
        var st = inTeam[p.id] ? '編隊' : (p.job ? '駐守' : (p.away || p.busy ? '外務' : '待命'));
        rows += '<tr><td>' + (i + 1) + '</td><td>' + esc(p.name) + '</td><td>' + esc(ident) + '</td><td>' + (GRADE_NAME[p.grade] || '?') + '</td><td>' + Logic.aptOf(p) +
          '</td><td>' + (REALM_NAME[(p.realm || 1) - 1] || p.realm) + '</td><td>' + (POST_NAME[p.post] || '') + '</td><td>' + st + '</td><td>' + esc(Logic.talentText(p, 3)) + '</td><td>' + x.s.toFixed(0) + '</td></tr>';
      });
    }
    var tp = teamPlan.map(function (t, i) { return '<div>第' + (i + 1) + '隊（估戰力 ' + t.power + '）：' + esc(t.names.join('、')) + '<br><small>' + esc(t.note) + '</small> <button data-team="' + i + '">照此編隊</button></div>'; }).join('');
    var outer = '';
    if (h && h.headcount && h.capacity) { var oi = Logic.outerIdle(h); outer = '外門 ' + h.headcount.unnamed + '／' + h.capacity.unnamed + '（閒置 ' + oi.idle + '・駐守 ' + oi.staff + '・隊伍中 ' + oi.inTeams + '）'; }
    box.querySelector('.wb').innerHTML = !cfg.panelOpen ? '' :
      '<div style="margin:4px 0">' + (sock ? '已借用遊戲連線' : '等待遊戲連線…') + '・' + (store ? '讀取遊戲資料' : (lastView ? '讀取連線資料' : '尚無資料')) + (outer ? '・' + outer : '') + '</div>' +
      tog('dryRun', '試跑（只列出，不真的做）') + tog('rankOn', '資質／天賦排名') +
      tog('officeOn', '自動補任執事／長老（只補空席，看天賦）') + tog('officeReplace', '　允許撤換明顯較差的現任者') +
      tog('jobOn', '自動派內門駐守資源建築／藏經閣（看該建築天賦）') + tog('jobReplace', '　天賦明顯較好時換下駐守者') +
      tog('teamSuggest', '分隊建議') + tog('autoFormOn', '自動依建議編隊（不派出）') +
      tog('dispatchOn', '自動派隊：回來的隊伍再去採集') +
      '<div>　採集座標（沒記錄時用）：<input data-t="x" type="number" value="' + (cfg.dispatchTarget && cfg.dispatchTarget.x != null ? cfg.dispatchTarget.x : '') + '" style="width:4.5em"> , <input data-t="y" type="number" value="' + (cfg.dispatchTarget && cfg.dispatchTarget.y != null ? cfg.dispatchTarget.y : '') + '" style="width:4.5em"></div>' +
      tog('recruitOuterOn', '自動招募外門到滿（保留資源）') +
      '<div>　每輪最多招 ' + num('recruitPerRound', cfg.recruitPerRound) + ' 人　同時招募隊伍 ' + num('recruitTeams', cfg.recruitTeams) + ' 隊　護送外門 ' + num('recruitEscort', cfg.recruitEscort) + ' 人</div>' +
      '<div>　保留比例 ' + num('reservePct', Math.round((cfg.reservePct || 0) * 100), '4em') + '%　至少保留 靈石' + num('reserve.stone', cfg.reserve.stone, '4em') + ' 仙材' + num('reserve.mat', cfg.reserve.mat, '4em') + ' 靈藥' + num('reserve.herb', cfg.reserve.herb, '4em') + '</div>' +
      tog('councilOn', '議事自動裁決（挑收益最高、缺的資源權重加倍）') +
      tog('craftOn', '產線自動主理＋人手＋丹房按境界備丹（突破丹＞重傷丹＞修煉丹）') +
      '<div>　每批數量 ' + num('craftQty', cfg.craftQty) + '　每線人手 ' + num('lineStaff', cfg.lineStaff) + ' 人</div>' +
      tog('forgeOn', '煉器自動制式裝（主力內門，武器＞法衣＞護符，品級跟境界）') +
      '<div>　主力資質門檻 ' + num('forgeApt', cfg.forgeApt) + ' 分以上　最多 ' + num('forgeTop', cfg.forgeTop) + ' 人（資源保留線用上面那組）</div>' +
      tog('exploreOn', '自動探索地圖（閒置全外門隊往未探索邊緣）') +
      '<div>　探索範圍 ' + num('exploreRange', cfg.exploreRange, '4.5em') + ' 格　深入未知 ' + num('exploreDepth', cfg.exploreDepth, '4.5em') + ' 格　同時探索 ' + num('exploreTeams', cfg.exploreTeams, '4.5em') + ' 隊</div>' +
      tog('towerOn', '自動爬鎮妖塔（最強內門＋外門逐層打，打輸停下）') + tog('openingOn', '自動打開山試煉（19關，優先於爬塔）') +
      '<div>　爬塔內門 ' + num('towerInner', cfg.towerInner) + ' 人　外門 ' + num('towerOuter', cfg.towerOuter) + ' 人</div>' +
      tog('breakOn', '內門自動突破（依資質篩選；飛升只提醒）') +
      '<div>　自動突破資質門檻 ' + num('breakAptMin', cfg.breakAptMin) + ' 分以上　靈石低於 ' + num('breakStoneMin', cfg.breakStoneMin, '4.5em') + ' 自動關突破止血</div>' +
      tog('breakOuterOn', '外門自動突破（逐境全開，會燒資源）') +
      tog('rebirthOn', '輪迴守護（預選鎖定最佳天賦＋自動用令）') +
      '<div>　自動用令資質門檻 ' + num('rebirthApt', cfg.rebirthApt) + ' 分以上</div>' +
      tog('dismissOn', '只留神仙天地（遣散玄品以下內門，不可復原）') + tog('buildOn', '建築自動升級（全滿才升主殿）') + tog('techOn', '科技自動研究（產出優先）') +
      '<div style="border:1px solid #6a5;border-radius:6px;padding:6px;margin:6px 0"><b>自動編隊設定</b><br>' +
      '每隊內門弟子 ' + num('teamSize', cfg.teamSize, '4em') + ' 人<br>' +
      '每隊外門弟子 ' + num('formOuter', cfg.formOuter, '4em') + ' 人（0＝不帶外門，自己填想要的人數）<br>' +
      '最多隊伍數 ' + num('teamLimitGuess', cfg.teamLimitGuess, '4em') + ' 隊（遊戲沒給上限欄位，自己調整）<br>' +
      '保留待命內門 ' + num('jobKeepIdle', cfg.jobKeepIdle, '4em') + ' 人</div>' +
      '<div>分數權重：資質' + num('w.apt', cfg.w.apt, '4em') + ' 品級' + num('w.grade', cfg.w.grade, '4em') + ' 天賦品' + num('w.talent', cfg.w.talent, '4em') + ' 境界' + num('w.realm', cfg.w.realm, '4em') + '</div>' +
      '<button data-act="run">立即執行一輪</button> <button data-act="diag">欄位診斷（下載檔案）</button> <button data-act="cmdlog">指令紀錄（下載）</button> <button data-act="send">一鍵傳給環奈</button>' +
      (h && h.named ? '<div style="margin-top:4px"><b>季末留任參考</b>（只看資質/品級/天賦，不看境界）：' + esc(Logic.seasonRank(h).slice(0, 20).map(function (x) { return x.p.name; }).join('、')) + '</div>' : '') +
      (function () {
        if (!h) return '';
        var out = '';
        var pr = Logic.pendingRank(h);
        if (pr.length) out += '<div style="margin-top:4px"><b>待安置候選 ' + pr.length + ' 人（前5）</b>' + pr.slice(0, 5).map(function (x) {
          return '<div>• ' + esc(x.p.name) + ' 資質' + (x.p.apt || '?') + ' ' + (GRADE_NAME[x.p.grade] || x.p.grade || '') + '品 ' + esc(Logic.talentText(x.p, 2)) + '</div>';
        }).join('') + '</div>';
        if (Array.isArray(h.wounded) && h.wounded.length) out += '<div style="color:#f99">傷員 ' + h.wounded.length + ' 人，記得醫治（自動醫治待欄位確認）</div>';
        return out;
      })() +
      (fullPlan.length ? '<div style="margin-top:4px;border:1px solid #555;border-radius:6px;padding:6px"><b>本輪全部計畫（' + fullPlan.length + ' 條，送出 ' + lastPlan.length + ' 條）</b><br>' + fullPlan.map(function (c) { return (lastPlan.indexOf(c) >= 0 ? '✓ ' : '… ') + esc(c.why); }).join('<br>') + '</div>' : '') +
      (planNotes.length ? '<div style="opacity:.8">' + planNotes.map(esc).join('<br>') + '</div>' : '') +
      (cfg.teamSuggest ? '<div style="margin-top:4px"><b>分隊建議</b>' + (tp || (function () {
        if (!h || !h.named) return '<div>還沒讀到宗門資料，等連線後自動顯示。</div>';
        var info = Logic.teamPoolInfo(h, Date.now());
        return '<div>目前組不出一隊：可編隊內門 ' + info.pool + ' 人，每隊需要 ' + Math.max(1, cfg.teamSize | 0) + ' 人' +
          '（內門共 ' + info.total + '：已編隊 ' + info.inTeam + '、駐守 ' + info.job + '、外出/重傷 ' + info.away + '、掌門 ' + info.hero + '）。' +
          (info.pool > 0 ? '把每隊內門人數調到 ' + info.pool + ' 以下就會顯示建議。' : '要先召回隊伍或解除駐守，才有人可編。') + '</div>';
      })()) + '</div>' : '') +
      (rows ? '<div style="max-height:260px;overflow:auto;margin-top:4px"><table style="border-collapse:collapse;font-size:11px"><tr><th>#</th><th>名字</th><th>身分</th><th>品</th><th>資質</th><th>境界</th><th>職務</th><th>狀態</th><th>主要天賦</th><th>分數</th></tr>' + rows + '</table></div>' : '') +
      '<div style="max-height:100px;overflow:auto;margin-top:4px;opacity:.8">' + log.map(esc).join('<br>') + '</div>';
  }
  function setPath(path, v) {
    var ks = path.split('.'), o = cfg;
    for (var i = 0; i < ks.length - 1; i++) o = o[ks[i]];
    o[ks[ks.length - 1]] = v;
  }
  function mount() {
    if (box || !document.body) return;
    box = document.createElement('div');
    box.id = 'wcs-auto-panel';
    box.style.cssText = 'position:fixed;right:8px;top:60px;z-index:99999;width:420px;max-height:82vh;overflow:auto;background:rgba(20,24,28,.92);color:#eee;font:12px/1.5 sans-serif;padding:8px;border-radius:8px;border:1px solid #6a5;';
    box.innerHTML = '<style>#wcs-auto-panel input[type=number]{background:#1b2026!important;color:#fff!important;border:1px solid #7a8!important;border-radius:4px!important;font-size:12px!important;padding:2px 4px!important;height:auto!important;min-height:0!important;line-height:1.4!important}#wcs-auto-panel button{background:#2e4a2e!important;color:#fff!important;border:1px solid #8c8!important;border-radius:4px!important;font-size:12px!important;padding:3px 8px!important;height:auto!important;min-height:0!important;line-height:1.4!important;cursor:pointer}#wcs-auto-panel input[type=checkbox]{width:auto!important;height:auto!important;vertical-align:middle}#wcs-auto-panel table th,#wcs-auto-panel table td{color:#eee!important;white-space:nowrap;padding:1px 3px}</style>' +
      '<div style="display:flex;justify-content:space-between;cursor:pointer" class="wh"><b>宗門助手 v1.4.24</b><span>' + (cfg.panelOpen ? '－' : '＋') + '</span></div><div class="wb"></div>';
    document.body.appendChild(box);
    try { var pp = JSON.parse(localStorage.getItem('wcsAuto.panelPos') || 'null'); if (pp && pp.x != null) { box.style.right = 'auto'; box.style.left = Math.max(0, Math.min(window.innerWidth - 60, pp.x)) + 'px'; box.style.top = Math.max(0, Math.min(window.innerHeight - 40, pp.y)) + 'px'; } } catch (e) {}
    var wh = box.querySelector('.wh'), drag = null;
    wh.style.cursor = 'move'; wh.style.userSelect = 'none'; wh.title = '拖曳移動，點擊收合/展開';
    wh.addEventListener('pointerdown', function (e) { drag = { sx: e.clientX, sy: e.clientY, ox: box.offsetLeft, oy: box.offsetTop, moved: false }; wh.setPointerCapture(e.pointerId); });
    wh.addEventListener('pointermove', function (e) { if (!drag) return; var dx = e.clientX - drag.sx, dy = e.clientY - drag.sy; if (Math.abs(dx) + Math.abs(dy) > 4) drag.moved = true; if (drag.moved) { box.style.right = 'auto'; box.style.left = Math.max(0, Math.min(window.innerWidth - 60, drag.ox + dx)) + 'px'; box.style.top = Math.max(0, Math.min(window.innerHeight - 40, drag.oy + dy)) + 'px'; } });
    wh.addEventListener('pointerup', function () { if (!drag) return; if (drag.moved) { try { localStorage.setItem('wcsAuto.panelPos', JSON.stringify({ x: box.offsetLeft, y: box.offsetTop })); } catch (e) {} } else { cfg.panelOpen = !cfg.panelOpen; save(); wh.lastChild.textContent = cfg.panelOpen ? '－' : '＋'; render(); } drag = null; });
    box.addEventListener('change', function (e) {
      var t = e.target;
      if (t.dataset.k) { cfg[t.dataset.k] = t.checked; if (t.dataset.k === 'towerOn' && t.checked) { try { w.localStorage.removeItem('wcsAuto.tower'); } catch (e) {} } save(); render(); }
      if (t.dataset.p) { var v = +t.value || 0; if (t.dataset.p === 'reservePct') v = Math.max(0, Math.min(100, v)) / 100; setPath(t.dataset.p, v); save(); }
      if (t.dataset.t) {
        cfg.dispatchTarget = cfg.dispatchTarget || {};
        cfg.dispatchTarget[t.dataset.t] = t.value === '' ? null : +t.value;
        if (!cfg.dispatchTarget.region) { var h = home(); cfg.dispatchTarget.region = h && h.home && h.home.region; }
        save();
      }
    });
    box.addEventListener('click', function (e) {
      var t = e.target;
      if (t.dataset.act === 'run') round();
      if (t.dataset.act === 'diag') { var h2 = home(); if (!h2) { note('尚無資料，無法診斷'); return; } var txt = Logic.diagnose(h2, (store && store.view) || lastView);
        try {
          var blob = new Blob([txt], { type: 'text/plain;charset=utf-8' });
          var a = document.createElement('a'); a.href = URL.createObjectURL(blob);
          a.download = 'wcs-diagnose-' + new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-') + '.txt';
          document.body.appendChild(a); a.click(); a.remove();
          setTimeout(function () { URL.revokeObjectURL(a.href); }, 5000);
          note('診斷檔案已下載，把檔案傳給瀨戶環奈即可');
        } catch (e) { note(txt); } }
      if (t.dataset.act === 'send') {
        var h3 = home(); if (!h3) { note('尚無資料'); return; }
        var txt3 = Logic.diagnose(h3, (store && store.view) || lastView);
        var done = function () { note('已複製診斷內容，貼到聊天傳給環奈即可'); };
        if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(txt3).then(done, function () { w.prompt('複製以下內容傳給環奈', txt3); });
        else w.prompt('複製以下內容傳給環奈', txt3);
      }
      if (t.dataset.act === 'cmdlog') {
        var txt2 = cmdLog.map(function (c) { return c.at + ' ' + c.type + ' ' + JSON.stringify(c.args); }).join('\n') || '尚無紀錄';
        try {
          var blob2 = new Blob([txt2], { type: 'text/plain;charset=utf-8' });
          var a2 = document.createElement('a'); a2.href = URL.createObjectURL(blob2);
          a2.download = 'wcs-cmdlog-' + new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-') + '.txt';
          document.body.appendChild(a2); a2.click(); a2.remove();
          note('指令紀錄已下載，傳給瀨戶環奈即可');
        } catch (e) { note(txt2); }
      }
      if (t.dataset.team != null) formSuggestedTeam(+t.dataset.team);
    });
    render();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount); else mount();
  setTimeout(loop, 15000);
  setInterval(function () { if (!running) render(); }, 30000);
})(typeof window !== 'undefined' ? window : this);
