import test from 'node:test';import assert from 'node:assert/strict';import {matchAction,actions} from '../src/access.ts';
test('所有可点操作都有可说口令',()=>{for(const name of Object.keys(actions))assert.equal(matchAction(name),name)})
test('正常语速、空格、标点与常用说法',()=>{for(const [input,action] of Object.entries({'请帮我读一下我的排班。':'读我的排班','请 放大 字号！':'放大字号','请帮我开始计时':'开始上岗','下班':'结束本班','把字放大':'放大字号','朗读本页':'读屏','暂停记账':'暂停计时','请顾客稍候':'请稍候','回应去冰少糖':'去冰少糖','提醒取餐':'播报八号取杯','请呼叫店长接管':'呼叫店长'}))assert.equal(matchAction(input),action,input)})
test('否定、问句、跨人、多步、不明口令均不执行',()=>{for(const text of ['不要下班','我几点下班？','帮别人上岗','帮安然上班','给E02计时','结束本班吗','请别上班','不要帮我下班','开始上岗？','上班然后下班','下班，欢迎顾客','如果下班','取消','未授权','能否放大字号','清空排班','自动排班','完成培训','加时90分钟','确认','__proto__','constructor',''])assert.equal(matchAction(text),null,text)})
