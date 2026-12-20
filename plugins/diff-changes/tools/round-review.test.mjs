import {test} from 'node:test'
import assert from 'node:assert/strict'
import {normalizeChecks} from '../hooks/round-review.js'
test('accepts only small browser assertions with constrained kinds',()=>{
 assert.deepEqual(normalizeChecks([{kind:'text',expected:'保存成功'}]),[{selector:'',state:'default',kind:'text',name:'',op:'equals',expected:'保存成功'}])
 assert.equal(normalizeChecks([{selector:'button',state:'hover',kind:'css',name:'box-shadow',op:'contains',expected:'rgba('}])[0].state,'hover')
})
test('does not accept tests that can execute code, arbitrary CSS or empty substring matches',()=>{
 for(const checks of [[],[{kind:'exec',expected:'true'}],[{kind:'css',name:'background-image',expected:'foo'}],[{kind:'text',op:'contains',expected:'  '}],[{kind:'enabled',expected:'maybe'}],[{kind:'attribute',name:'onclick',expected:'alert(1)'}],Array(7).fill({kind:'text',expected:'ok'})])assert.throws(()=>normalizeChecks(checks))
})
