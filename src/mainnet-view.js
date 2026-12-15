import {escapeHtml as e,shorten} from './utils.js';
import {PUBLIC_EXPLORER,CIRCLE_USDC_ISSUER} from './mainnet.js';
const safe=v=>e(String(v??''));
export function renderMainnetPage(m){
  const snapshot=m.snapshot,connected=Boolean(m.address),busy=Boolean(m.busy);
  const balance=code=>snapshot?.balances?.find(b=>b.code===code)?.amount;
  const summary=connected?'<span class="tag confirmed">Billetera conectada</span>':'<span class="tag pending">Sin conectar</span>';
  return `<section class="mainnet-shell">
    <div class="page-header"><div><span class="eyebrow">Red pública</span><h1>Stellar Mainnet</h1>
      <p>Envía y recibe XLM o USDC de Circle con tu propia billetera. Sin custodia de AYNQORA.</p></div>${summary}</div>
    <div class="mainnet-real-notice" role="note"><strong>Dinero real</strong><span>Esta red mueve activos con valor. Comprueba siempre el destinatario, el activo y el memo antes de firmar. Testnet permanece separada.</span></div>
    <div class="mainnet-top">
      <section class="card panel mainnet-identity"><div class="card-head"><h2>Mi billetera</h2>${connected?`<button type="button" class="btn btn-outline btn-small" data-action="mainnet-disconnect" ${busy?'disabled':''}>Desconectar</button>`:''}</div>
        ${connected?`<code class="mainnet-address">${safe(m.address)}</code>
          <div class="mainnet-actions"><button class="btn btn-soft btn-small" type="button" data-action="copy" data-copy="${safe(m.address)}">Copiar dirección</button>
          <button type="button" class="btn btn-outline btn-small" data-action="mainnet-refresh" ${busy?'disabled':''}>Actualizar saldos</button></div>
          ${m.networkUnverified?'<p class="tiny">Esta billetera no informa su red. AYNQORA exigirá una firma de Mainnet antes de enviar fondos.</p>':''}
          <div class="mainnet-balances"><div><small>XLM</small><strong>${safe(balance('XLM')??'—')}</strong></div><div><small>USDC</small><strong>${safe(balance('USDC')??'—')}</strong></div></div>
          <p class="tiny">USDC oficial de Circle · emisor ${safe(shorten(CIRCLE_USDC_ISSUER,7,7))}. Para recibir USDC necesitas una trustline habilitada en tu billetera.</p>`
          :`<p>Conecta Varial, LOBSTR, xBull, Albedo u otra billetera compatible con Stellar. AYNQORA no solicita ni almacena frases de recuperación o claves privadas.</p>
          <button class="btn btn-primary" type="button" data-action="mainnet-connect" ${busy?'disabled':''}>Conectar billetera real</button>`}
        ${m.error?`<p class="notice warning" role="alert">${safe(m.error)}</p>`:''}
      </section>
      <section class="card panel mainnet-receive"><div class="card-head"><h2>Recibir en Mainnet</h2></div>
        ${connected?`<div id="mainnet-receive-qr" class="mainnet-qr" role="img" aria-label="QR Stellar Mainnet"></div>
          <p class="tiny">Comparte esta dirección únicamente para recibir activos de la red pública de Stellar. Para USDC debes tener la trustline del emisor oficial.</p>
          <button type="button" class="btn btn-outline btn-small" data-action="copy" data-copy="${safe(m.address)}">Copiar dirección</button>`
          :'<p class="muted">Conecta tu billetera para visualizar tu QR y dirección de recepción.</p>'}
      </section>
    </div>
    <section class="card panel mainnet-transfer"><div class="card-head"><h2>Enviar fondos reales</h2></div>
      ${m.review?`<div class="mainnet-review" role="region" aria-label="Revisar transferencia">
        <h3>Confirmar los datos</h3>
        <dl><dt>Red</dt><dd>Stellar Mainnet</dd><dt>Destino</dt><dd class="mainnet-hash">${safe(m.review.params.destination)}</dd>
        <dt>Monto</dt><dd>${safe(m.review.params.amount)} ${safe(m.review.params.asset)}</dd><dt>Memo</dt><dd>${safe(m.review.params.memo||'Sin memo')}</dd>
        <dt>Comisión estimada</dt><dd>${safe(m.review.feeXlm)} XLM</dd></dl>
        <p class="tiny">La transferencia requiere una firma explícita en tu billetera. Las operaciones confirmadas no pueden deshacerse.</p>
        <div class="mainnet-actions"><button class="btn btn-primary" type="button" data-action="mainnet-confirm" ${busy?'disabled':''}>Confirmar y firmar en billetera</button>
          <button class="btn btn-outline" type="button" data-action="mainnet-cancel" ${busy?'disabled':''}>Cancelar</button></div></div>`
        :`<form id="mainnet-send-form">
          <div class="field"><label for="mainnet-destination">Dirección del destinatario (G...)</label><input id="mainnet-destination" name="destination" autocomplete="off" spellcheck="false" maxlength="56" placeholder="G..." required ${!connected||busy?'disabled':''}></div>
          <div class="form-grid"><div class="field"><label for="mainnet-amount">Importe</label><input id="mainnet-amount" name="amount" type="text" inputmode="decimal" maxlength="24" placeholder="0.00" required ${!connected||busy?'disabled':''}></div>
            <div class="field"><label for="mainnet-asset">Activo</label><select id="mainnet-asset" name="asset" ${!connected||busy?'disabled':''}><option value="XLM">XLM</option><option value="USDC">USDC (Circle)</option></select></div></div>
          <div class="field"><label for="mainnet-memo">Memo (si corresponde)</label><input id="mainnet-memo" name="memo" maxlength="28" placeholder="Requerido por algunos exchanges" autocomplete="off" ${!connected||busy?'disabled':''}></div>
          <button class="btn btn-primary" type="submit" ${!connected||!snapshot||busy?'disabled':''}>Revisar transferencia</button>
        </form>`}
      ${m.pending?`<div class="mainnet-result" role="status"><strong>${m.pending.confirmed?'Transferencia confirmada':'Resultado pendiente de verificar'}</strong>
        <p>Hash: <a href="${PUBLIC_EXPLORER+'/tx/'+safe(m.pending.hash)}" target="_blank" rel="noopener noreferrer">${safe(shorten(m.pending.hash,10,8))}</a></p>
        ${!m.pending.confirmed?'<button class="btn btn-outline btn-small" data-action="mainnet-check" type="button">Consultar en Stellar</button>':''}
        <p class="tiny">Si el estado es incierto, verifica el hash antes de volver a intentar la transferencia.</p></div>`:''}
    </section>
    <section class="card panel mainnet-history"><div class="card-head"><h2>Movimientos en Mainnet</h2></div>
      ${snapshot?.operations?.length?`<div class="mainnet-movements">${snapshot.operations.map(op=>`<a href="${PUBLIC_EXPLORER+'/tx/'+safe(op.hash)}" target="_blank" rel="noopener noreferrer"><strong>${op.to===m.address?'Recibido':'Enviado'} · ${safe(op.amount)} ${safe(op.code)}</strong>
        <span>${safe(op.code==='USDC'&&op.issuer!==CIRCLE_USDC_ISSUER?'Emisor diferente · ':'' )}${safe(op.created?.slice(0,10)||'')} · ${safe(shorten(op.hash,7,7))}</span></a>`).join('')}</div>`
      :'<p class="tiny">Conecta una billetera para consultar sus movimientos recientes en la red pública.</p>'}
    </section>
  </section>`;
}
