const pitchColor = '#214936', homeColor = '#88d9fb', awayColor = '#ffaf89';

export function createPitchPainter(canvas) {
  const ctx=canvas.getContext('2d');
  function circle(x,y,r,fill) {
    ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);
    if(fill){ctx.fillStyle=fill;ctx.fill();}else ctx.stroke();
  }

  return function drawPitch(frame,side,overlay) {
    ctx.setTransform(canvas.width/109,0,0,canvas.height/72,0,0);
    ctx.fillStyle=pitchColor;ctx.fillRect(0,0,109,72);ctx.translate(2,2);
    for(let band=0;band<10;band+=2){ctx.fillStyle='#244d39';ctx.fillRect(band*10.5,0,10.5,68);}
    overlay?.();
    ctx.strokeStyle='#d2e2cf';ctx.lineWidth=.18;
    ctx.strokeRect(0,0,105,68);ctx.beginPath();ctx.moveTo(52.5,0);ctx.lineTo(52.5,68);ctx.stroke();
    circle(52.5,34,9.15);circle(52.5,34,.28,'#e1ebdd');
    for(const x of [0,105]){
      const dir=x===0?1:-1;
      ctx.strokeRect(x,13.84,dir*16.5,40.32);ctx.strokeRect(x,24.84,dir*5.5,18.32);
      ctx.strokeRect(x,30.34,-dir*1.35,7.32);circle(x+dir*11,34,.25,'#e1ebdd');
    }
    const participants = new Set(frame.activePlays?.filter(p=>p.side===side).flatMap(p=>Object.values(p.actors)));
    for(const p of frame.players){
      if(!p.active)continue;
      if(participants.has(p.key)){ctx.strokeStyle='#f1f6b4';ctx.lineWidth=.24;circle(p.x,p.y,1.57);}
      circle(p.x,p.y,1.16,p.side===0?homeColor:awayColor);
      ctx.strokeStyle='#12231d';ctx.lineWidth=.15;circle(p.x,p.y,1.16);
      ctx.fillStyle='#101d18';ctx.font='bold 1.28px sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';
      ctx.fillText(p.number,p.x,p.y+.04);
    }
    circle(frame.ball.x,frame.ball.y,.58,'#f6f6ee');ctx.strokeStyle='#16221c';ctx.lineWidth=.17;circle(frame.ball.x,frame.ball.y,.58);
  }
}
