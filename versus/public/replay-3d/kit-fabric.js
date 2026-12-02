// The glTF shirt occupies the top band of the atlas, with the front and back
// panels centered at U=.25 and U=.75. Clip decoration to the shirt band.
export function paintKitFabric(ctx, width, height, {shirt,accent,pattern}) {
  ctx.fillStyle=shirt;
  ctx.fillRect(0,0,width,height);
  if (!accent || !pattern) return;
  ctx.save();
  ctx.beginPath();ctx.rect(0,0,width,height);ctx.clip();
  ctx.fillStyle=accent;
  const cell=Math.round(width/22), row=Math.round(height/8);
  switch(pattern){
    case 'vertical':
      for(let x=0;x<width;x+=cell*2)ctx.fillRect(x,0,cell,height);
      break;
    case 'hoops':
      for(let y=0;y<height;y+=row*2)ctx.fillRect(0,y,width,row);
      break;
    case 'checks':
      for(let j=0;j*row<height;j++){
        for(let x=(j%2)*cell;x<width;x+=cell*2)ctx.fillRect(x,j*row,cell,row);
      }
      break;
    case 'centre':
      for(const center of [.25,.75])ctx.fillRect(width*(center-.048),0,width*.096,height);
      break;
    case 'sleeves':
      for(const center of [0,.5,1])ctx.fillRect(width*(center-.09),0,width*.18,height);
      break;
    case 'sash':
      ctx.lineWidth=width*.07;ctx.strokeStyle=accent;
      for(const [start,end] of [[.36,.14],[.64,.86]]){
        ctx.beginPath();ctx.moveTo(width*start,-4);ctx.lineTo(width*end,height+4);ctx.stroke();
      }
      break;
    case 'solid':
      ctx.fillRect(0,0,width,Math.max(1,Math.round(height*.018)));
      break;
  }
  ctx.restore();
}
