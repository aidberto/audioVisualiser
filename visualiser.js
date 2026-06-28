let W = 850, H = 560;

let soundFile = null, isPlaying = false;
let eqIn, eqOut, finalMix, fft, amp;

//eq array, storing each band as an object
const EQ = [
  { name:'Low',      type:'lowshelf',  freq:120,   q:0.8, gain:0,  range:'20–120 Hz' },
  { name:'Low-Mid',  type:'peaking',   freq:350,   q:1.0, gain:0,  range:'120–400 Hz' },
  { name:'Mid',      type:'peaking',   freq:1000,  q:1.0, gain:0,  range:'400–2 kHz' },
  { name:'High-Mid', type:'peaking',   freq:3000,  q:1.0, gain:0,  range:'2–6 kHz' },
  { name:'High',     type:'highshelf', freq:6000,  q:0.8, gain:0,  range:'6–16 kHz' }
];
let eqNodes = []; //pushed in setup
let eqGainSliders = [], eqQSliders = [];

//fx and respective controls
let delayFx, distortionFx, reverbFx;
let chkDelay, chkDist, chkRev;
let delayTimeSlider, delayFeedbackSlider, distAmtSlider, revTimeSlider, revDecaySlider, revMixSlider;

//transport + ui
let fileInput, btnPlayPause, btnStop, btnReset, modeSelect, volSlider;

//playback seeker state definition
let seeker, seekerDragging = false;

let mode = 'Fluid';
const spectrumBins = 2048; //fft bins
const spectrumSmooth = 0.7; //high value = smoother response, low = faster response (jittery)

let hueBase = 240;
let levelSmooth = 0, lastLevel = 0, beatHold = 0;
let particles = [];


// fractal parameters
let fractal = {
  sizeMult: 0.25,
  brLenRatio: 0.67,
  limit: 0,
  timePhase: 0,
  pulse: 1
};

const laserCount = 30;
let lasers = [];
let laserSpread;

function initLasers() {
  lasers = [];
  const fMin = 60, fMax = 12000; // frequency span the lasers respond to
  for (let i = 0; i < laserCount; i++) {
    // normalise value
    const t1 = i / laserCount;
    const t2 = (i + 1) / laserCount;
    //logarithmic spacing
    const f1 = fMin * Math.pow(fMax / fMin, t1);
    const f2 = fMin * Math.pow(fMax / fMin, t2);


    lasers.push({ side: 'left',  row: i, f1, f2, smooth: 0, len: 0 });
    lasers.push({ side: 'right', row: i, f1, f2, smooth: 0, len: 0 });
  }
}

function setup() {
  createCanvas(W, H);
  laserSpread = radians(50);
  colorMode(HSB, 360, 100, 100, 100);
  noStroke();
  
  //set up eq io
  eqIn = new p5.Gain();
  eqOut = new p5.Gain();

  //build eq chain
  EQ.forEach(def => {
    const f = new p5.Filter(def.type); //type (lowshelf peaking etc)
    f.freq(def.freq); //center freq
    f.res(def.q); //resonance / q (range of frequency arouind center)
    f.gain(def.gain);
    eqNodes.push(f);
  });
  eqIn.disconnect(); //ensure not connected to output !! this caused issues in earlier iterations of the project
  eqIn.connect(eqNodes[0]);
  //!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!
  for (let i = 0; i < eqNodes.length - 1; i++) eqNodes[i].connect(eqNodes[i + 1]); //connect each band to the next
  eqNodes[eqNodes.length - 1].connect(eqOut); //connect the last band to eq out
  
  //the above code is written like this to link all bands to a singular output. the signal travels from the lows to the highs then to eqout

  finalMix = new p5.Gain();
  finalMix.amp(0.9);
  finalMix.connect();

  eqOut.connect(finalMix); //this routes the completed chain to the final mix to output audio and create visuals

  //declare filters and append changes to final mix
  delayFx = new p5.Delay();
  delayFx.process(eqOut, 0.25, 0.35, 2200);
  delayFx.drywet(0.0);
  delayFx.connect(finalMix);

  distortionFx = new p5.Distortion(0.0);
  distortionFx.process(eqOut, 0.0);
  distortionFx.connect(finalMix);

  reverbFx = new p5.Reverb();
  reverbFx.process(eqOut, 2.5, 2.0, 0.0);
  reverbFx.connect(finalMix);

  fft = new p5.FFT(spectrumSmooth, spectrumBins); //frequency analysis(smooth value, detail level)
  fft.setInput(finalMix);
  amp = new p5.Amplitude(); //measure loudness
  amp.setInput(finalMix);

  buildUI();
  initLasers();
}

function draw() {
  background(0, 0, 8);
  if (!soundFile) {
    drawCentered('Upload a music file'); //default message
    return; 
  }

  if (mode === 'Bars') drawBars();
  else drawFluid();

  if (soundFile && isPlaying && !seekerDragging && soundFile.duration() > 0) { //update seeker when user is not scrubbing
    seeker.value(soundFile.currentTime() / soundFile.duration()); //normalise progress value and set it to the seekers value
  }
}



// UI UI UI UI UI UI UI UI UI UI UI UI UI UI UI UI UI UI UI UI UI UI UI UI
function buildUI() {
  const r1 = createDiv().addClass('row controlsRow');
  
  //select files
  fileInput = createFileInput(onFile, false).parent(r1).addClass('fileInput');

  //player controls
  btnPlayPause = createButton('Play').mousePressed(togglePlay).parent(r1).addClass('btn');
  btnStop = createButton('Stop').mousePressed(stopAudio).parent(r1).addClass('btn');
  btnReset = createButton('Reset EQ + Effects').mousePressed(resetAll).parent(r1).addClass('btn btnSecondary');

  //change between modes
  modeSelect = createSelect().parent(r1).addClass('select');
  modeSelect.option('Fluid');
  modeSelect.option('Bars'); 
  modeSelect.changed(()=>mode=modeSelect.value());

  //playback seeking slider
  seeker = createSlider(0, 1, 0, 0.001) //min, max, default, initial value
    .parent(r1)
    .addClass('slider seeker')
    .mousePressed(() => seekerDragging = true) //dont update seeker when dragging
    .mouseReleased(() => {
      if (soundFile && soundFile.duration() > 0) { //check if file is uploaded and duration is valid
        const wasPlaying = isPlaying; //store playback state 
        const pos = constrain(seeker.value(), 0, 1) * soundFile.duration(); //clamp seeker between 0-1 (ep) multiply by duration
        soundFile.jump(pos); //jump to scrubbed pos
        if (!wasPlaying) { //if paused stay paused
          soundFile.pause();
          isPlaying = false;
          btnPlayPause.html('Play');
        }
      }
      seekerDragging = false; //seeker move automatically when no interaction
    });

  createSpan('│').parent(r1).addClass('sep');

  //volume (now responsiveness)
  volSlider = createSlider(0, 100, 90, 1).parent(r1).addClass('slider volume');
  createSpan('Responsiveness').parent(r1).addClass('label volumeLabel');
  
  volSlider.input(() => {
    const vol = volSlider.value() / 100;
    finalMix.amp(vol); // no longer changes the volume of the outputted audio, only affects how much the visualiser reacts
  });
  
  //EQ section
  const eqP = createDiv().addClass('panel');
  createSpan('5-Band EQ').parent(eqP).addClass('heading');
  
  //one row per band
  EQ.forEach((def, i) => {
    const row = createDiv().addClass('row').parent(eqP);
    createSpan(def.name).parent(row).addClass('eqLabel');

    createSpan('Gain dB').parent(row).addClass('label inline');
    const g = createSlider(-12, 12, def.gain, 0.1).parent(row).addClass('slider sliderGain');
    
    g.input(()=>eqNodes[i].gain(g.value()));
    eqGainSliders.push(g);

    createSpan('Q').parent(row).addClass('label inline ml6');
    const q = createSlider(0.2, 5.0, def.q, 0.05).parent(row).addClass('slider sliderQ');
    q.input(()=>eqNodes[i].res(q.value()));
    eqQSliders.push(q);

    createSpan(def.range).parent(row).addClass('rangeText');
  });

  //FX section
  const fxP = createDiv().addClass('panel');
  createSpan('Effects').parent(fxP).addClass('heading');
  
  //delay
  const dR = createDiv().addClass('row').parent(fxP);
  
  chkDelay = createCheckbox('Delay',false).parent(dR).addClass('checkbox');
  chkDelay.changed(()=>delayFx.drywet(chkDelay.checked()?0.35:0.0));
  
  createSpan('Time').parent(dR).addClass('label inline');
  delayTimeSlider = createSlider(0.05, 0.75, 0.25, 0.01).parent(dR).addClass('slider sliderDelayTime');
  delayTimeSlider.input(()=>delayFx.delayTime(delayTimeSlider.value()));
  
  createSpan('Feedback').parent(dR).addClass('label inline');
  delayFeedbackSlider = createSlider(0.05, 0.8, 0.35, 0.01).parent(dR).addClass('slider sliderDelayFeedback');
  delayFeedbackSlider.input(()=>delayFx.feedback(delayFeedbackSlider.value()));

  //distortion
  const distR = createDiv().addClass('row').parent(fxP);
  
  chkDist = createCheckbox('Distortion', false).parent(distR).addClass('checkbox');
  chkDist.changed(()=>distortionFx.drywet(chkDist.checked()?0.6:0.0));
  
  createSpan('Amount').parent(distR).addClass('label inline');
  distAmtSlider = createSlider(0.0, 1.0, 0.0, 0.01).parent(distR).addClass('slider sliderDistAmt');
  distAmtSlider.input(()=>distortionFx.set(distAmtSlider.value(), '2x'));

  //reverb
  const revR = createDiv().addClass('row').parent(fxP);
  
  chkRev = createCheckbox('Reverb', false).parent(revR).addClass('checkbox');
  chkRev.changed(()=>reverbFx.amp(chkRev.checked()?1:0));
  
  createSpan('Time').parent(revR).addClass('label inline');
  revTimeSlider = createSlider(0.2, 8.0, 2.5, 0.1).parent(revR).addClass('slider sliderRev');
  
  createSpan('Decay').parent(revR).addClass('label inline');
  revDecaySlider = createSlider(0.2, 8.0, 2.0, 0.1).parent(revR).addClass('slider sliderRev');
  
  createSpan('Mix').parent(revR).addClass('label inline');
  revMixSlider = createSlider(0.0, 1.0, 0.0, 0.01).parent(revR).addClass('slider sliderRev');

  function setRev(){ reverbFx.set(revTimeSlider.value(), revDecaySlider.value(), revMixSlider.value()); }
  revTimeSlider.input(setRev); revDecaySlider.input(setRev); revMixSlider.input(setRev);
}



// FILE
function onFile(file) {
  if (file && file.file && /^audio\//.test(file.file.type)) { //check file exists and make sure its audio
    if (soundFile) stopAudio(); //stops any played audio
    soundFile = loadSound(file.data, ()=>{ //load new file
      soundFile.disconnect(); //!!!!!!! important line to prevent default routing to output
      soundFile.connect(eqIn); //connect to eq chain
      btnPlayPause.html('Play');  
      isPlaying = false;
      if (seeker) seeker.value(0);
    }, err => { 
      console.error(err); alert('Error: Cannot load that file');
    });
  } else { 
    alert('Please choose an audio file'); 
  }
}




function togglePlay() {
  const ac = getAudioContext();  //p5.sound runs through this instance
  if (ac.state !== 'running') ac.resume(); //!!!!!!! resume ac before playing audio. issues w browser w/o this
  if (!soundFile) return;
  
  if (!isPlaying) {
    soundFile.loop(); 
    isPlaying = true; btnPlayPause.html('Pause'); 
  } else { 
    soundFile.pause(); 
    isPlaying = false; btnPlayPause.html('Play'); 
  }
}


function stopAudio(){
  if (soundFile){
    soundFile.stop();
    isPlaying = false;
    btnPlayPause.html('Play');
    if (seeker) seeker.value(0);
  }
}


// reset button functionality
function resetAll(){
  EQ.forEach((def,i)=>{
    eqNodes[i].freq(def.freq);
    eqNodes[i].res(def.q);
    eqNodes[i].gain(def.gain);
    eqGainSliders[i].value(def.gain);
    eqQSliders[i].value(def.q);
  });

  chkDelay.checked(false); 
  delayFx.drywet(0.0); 
  delayTimeSlider.value(0.25); 
  delayFeedbackSlider.value(0.35); 
  delayFx.delayTime(0.25); 
  delayFx.feedback(0.35);
  
  chkDist.checked(false); 
  distortionFx.drywet(0.0); 
  distAmtSlider.value(0.0); 
  distortionFx.set(0.0, '2x');
  
  chkRev.checked(false);  
  reverbFx.amp(0); 
  revTimeSlider.value(2.5); 
  revDecaySlider.value(2.0);
  revMixSlider.value(0.0); 
  reverbFx.set(2.5,2.0,0.0);
  finalMix.amp(0.9); 
  volSlider.value(90);
}




// BARS BARS BARS BARS BARS BARS BARS BARS BARS BARS BARS BARS BARS BARS BARS BARS BARS BARS
function drawBars() {
  const spectrum = fft.analyze();
  const bars = 64; // how many bars are visible
  const fMin = 20; //min freq
  const fMax = 18000; // max freq
  const barW = width / bars;

  const sr   = getAudioContext().sampleRate || 44100; //sample rate
  const nyq  = sr / 2; //nyquist freq = 1/2 sample rate

  for (let i = 0; i < bars; i++) {
    //express bars as fraction to determine where each bar lays 0 (left) - 1 (right)
    const t1 = i / bars;
    const t2 = (i + 1) / bars;
    
    //convert to logarithmic frequency (IMPORTANT)!!!!!!!!!!!!!!!!!
    let f1 = fMin * Math.pow(fMax / fMin, t1);
    let f2 = fMin * Math.pow(fMax / fMin, t2);
    
    //convert frequency to FFT indicies to spread equally across the
    let i1 = Math.floor((f1 / nyq) * (spectrum.length - 1)); //min freq for band
    let i2 = Math.ceil((f2 / nyq) * (spectrum.length - 1)); //max freq for band


    const minBinsPerBar = 3;//safeguard to prevent bars from flickering or 0 division
    if (i2 - i1 + 1 < minBinsPerBar) { // number of FFT bins assigned to the respective bar
      const need = minBinsPerBar - (i2 - i1 + 1); //how many bins are missing in the bars range, if bar < 3
      i1 = Math.max(0, i1 - Math.ceil(need / 2)); // < V expand the bins from the centre to reach minimum amount of bin for the bar 
      i2 = Math.min(spectrum.length - 1, i2 + Math.floor(need / 2));
    }

    //average the bins in the bar with fallback
    let sum = 0, count = 0;
    for (let k = i1; k <= i2; k++) { //start and end for each bar
      sum += spectrum[k]; count++; //average amp for band
    }
    const energy = count ? sum / count : 0; // energy is set to average amplitude for the frequency the bar responds to
    const h = map(energy, 0, 255, 2, height * 0.75); // convert energy to height of bar, min = 0, max = 0.75
    
    //determine colour based on frequency
    const fEdge = (i1 / (spectrum.length - 1)) * nyq; //frequency i bar represents
    const hue = map(Math.log10(max(30, fEdge)), Math.log10(30), Math.log10(nyq), 200, 340); //without this colours cluster in high end
        
    fill(hue, 70, 95, 90);
    rect(i * barW, height - h, barW * 0.9, h, 4);
  }
}



// FLUID FLUID FLUID FLUID FLUID FLUID FLUID FLUID FLUID FLUID
function drawFluid(){
  fft.analyze();
  
  //declare the frequency ranges to map elements to
  const bass = fft.getEnergy(20, 140);
  const mid  = fft.getEnergy(300, 2000);
  const tre  = fft.getEnergy(4000, 12000);

  const lvl = amp.getLevel();
  levelSmooth = lerp(levelSmooth, lvl, 0.15); //smooth out the amplitude
  const beat = levelSmooth - lastLevel > 0.02 && levelSmooth > 0.05; //beat detection comparing the difference between the previous frame
  lastLevel = levelSmooth;
  if (beat) beatHold = 10; //sustain beat detection so elements can move for 10 frames
  if (beatHold > 0) beatHold--;

  //change colours of rectangle overlay based on normalised amplitude
  hueBase = (hueBase + map(tre,0,255,0.2,1.2)) % 360;
  const bgHue = (hueBase + map(mid,0,255,-20,20)) % 360; //background colour shift mapped to mid freq
  fill(bgHue, 40, 12 + levelSmooth*40, 100);
  rect(0,0,width,height);

  push();
  translate(width/2, height/2);
  
  //declared variables for reference
  const spokes = 180;
  const fMin = 20, fMax = 14000;
  const rBase = 90 + map(bass,0,255,0,80); //radius of main circle expands with bass
  const ringRot = frameCount * 0.01 + levelSmooth*1.2; //increase speed of rotation based on smoothed amp

  rotate(ringRot);
  strokeWeight(2);

  for (let i = 0; i < spokes; i++) {
    //normalise positioins between 0-1
    const t1 = i / spokes;
    const t2 = (i + 1) / spokes;
    //convert to log
    const f1 = fMin * Math.pow(fMax / fMin, t1);
    const f2 = fMin * Math.pow(fMax / fMin, t2);

    let energy = fft.getEnergy(f1, f2);
    energy = pow(map(energy, 0, 255, 0, 1), 0.75) * 255; //scale spoke based of energy of each freq

    const angle = (i / spokes) * TWO_PI; //calculate angle across the circle
    const mag = map(energy, 0, 255, 10, 180); //line length 

    const r1 = rBase;
    const r2 = rBase + mag;
    //calculate colour of the spoke
    const hue = (hueBase + i * 1.2) % 360;
    stroke(hue, 70, 98, 70);
    //convert from polar form to cartesian form to plot, each spoke is oriented by the angle variable
    line(cos(angle)*r1, sin(angle)*r1, cos(angle)*r2, sin(angle)*r2);
  }
  noStroke();

  //custom layered shapes 
  const shape = int(map(tre,0,255,3,9));
  
  for (let k=0; k<3; k++){ // iterator to specify 3 layered shapes
    //colour and hue are different between the layers
    const alpha = 20 + k*14, sat = 50 + k*18;
    fill((bgHue + k*24)%360, sat, 98, alpha);
    
    beginShape();
    for (let t=0;t<TWO_PI;t+=0.03){ //specify current angle around the circle
      const n = noise( // used instead of random to make smoother values
        cos(t+k)*0.9 + frameCount*0.008, // x axis
        sin(t-k)*0.9 + frameCount*0.006, // y axis
        k*0.25 + shape*0.03 // z axis
        // k is used to offset each layer to make them move in different ways
      );
      const r = rBase*0.6 + n * map(mid,0,255,60,180) + k*22; // use noise to manipulate the radius of shape
      vertex(cos(t)*r, sin(t)*r); // add vertex at the radius calculated from noise
    }
    endShape(CLOSE);
  }

  //outer rings beat reaction
  const ringCount = 3;
  for (let i=0;i<ringCount;i++){
    const rad = rBase + 40 + i*28 + map(mid,0,255,0,40); // map the radius of the outer ring to bass to make them expand on beat
    stroke((hueBase + i*30)%360, 60, 95, 60); // offset colour of rings from eachother by 30deg
    strokeWeight( beatHold>0 ? 6-i : 2 ); // rings grow differently on beat
    noFill();
    ellipse(0,0, rad*2, rad*2);
  }
  pop();
  
//waveform line that spans the screen
    const wf = fft.waveform(); {
    push();
    blendMode(MULTIPLY);
    noFill();
    stroke((hueBase + 220) % 360, 25, 80, 100);
    strokeWeight(1.2);

    beginShape();
    for (let i = 0; i < wf.length; i++) {
      const x = map(i, 0, wf.length - 1, 0, width); // span across canvas
      const y = map(wf[i], -1, 1, height * 0.25, height * 0.75); //height based on amp
      vertex(x, y);
    }
    endShape();

    //duplicate of above with different hsb values for more depth
    stroke((hueBase + 200) % 360, 30, 95, 8);
    strokeWeight(3);
    beginShape();
    for (let i = 0; i < wf.length; i++) {
      const x = map(i, 0, wf.length - 1, 0, width);
      const y = map(wf[i], -1, 1, height * 0.25, height * 0.75);
      vertex(x, y);
    }
    endShape();
    pop();
  }

  // FRACTAL FRACTAL FRACTAL FRACTAL FRACTAL FRACTAL FRACTAL FRACTAL FRACTAL FRACTAL
  if (beat) fractal.pulse = 1.0;
  fractal.pulse *= 0.92; //decay by 0.92 each frame
  fractal.timePhase += 0.012 + map(tre,0,255,0.0,0.025); // add speed of growth based on high notes and store for movement

  // angle of fractal spread the fractal
  const angle =0.12+ map(mid, 0, 255, 0.08, 0.95)+ fractal.pulse * 0.38;


  const baseLen = (height * fractal.sizeMult) * (0.85 + map(bass,0,255,0.0,0.35)); //bass increases length of stem
  const targetDepth = floor(map(constrain(levelSmooth,0,0.35), 0, 0.35, 7, 10)); 
  const depth = constrain(targetDepth, 5, 10); // amplitude makes fractal repeat more

  push();
  translate(width/2, height*0.96);
  blendMode(ADD); //give glow to fractal
  

  const strokeSat = 55 + map(tre,0,255,0,25); // highs increase sat
  const strokeBri = 85 + map(bass,0,255,0,10); // bass changes brightness
  const strokeAlpha = 55 + (beatHold>0 ? 20 : 0); // tree becomes thicker on a confirmed beat
  const baseHue = (hueBase + 12) % 360;
  
  stroke(baseHue, strokeSat, strokeBri, strokeAlpha);
  strokeWeight(map(bass,0,255,1.0,2.6));
  noFill();
  
  //draw fractal based on computed values above
  drawFractal(baseLen, depth, angle, fractal.brLenRatio, baseHue);
  blendMode(BLEND);
  pop();

  //particles on very low freq
  if (beat) spawnParticles(int(map(bass,0,255,4,20))); //spawnParticles(n)
  updateParticles();
  
  //draw lasers
  updateLasers();
  drawLasers();
}


// functions for fractal tree to be called in the fluid mode
function drawFractal(len, depth, ang, ratio, hue0){
  // trunk
  line(0, 0, 0, -len); // draw upwards 
  translate(0, -len); // set origin to tip to make room for child branches
  if (depth <= 0 || len <= fractal.limit) return; // stop condition of depth or length is 0

  // right child branches
  push();
  rotate(ang);
  // slightly vary hue
  stroke((hue0 + 6) % 360, getStrokeSat(), getStrokeBri(), getStrokeAlpha());
  branchFractal(len * ratio, depth - 1, ang, ratio, (hue0 + 6) % 360); // draw anotther branch at tip
  pop();

  // left child branches
  push();
  rotate(-ang);
  //slightly vary hue
  stroke((hue0 + 12) % 360, getStrokeSat(), getStrokeBri(), getStrokeAlpha());
  branchFractal(len * ratio, depth - 1, ang, ratio, (hue0 + 12) % 360); // draw anotther branch at tip
  pop();
}

//duplicate of above (with minor changes in hue)
function branchFractal(len, depth, ang, ratio, hue0){
  line(0, 0, 0, -len);
  translate(0, -len);
  if (depth <= 0 || len <= fractal.limit) return;

  push();
  rotate(ang);
  stroke((hue0 + 5) % 360, getStrokeSat(), getStrokeBri(), getStrokeAlpha());
  branchFractal(len * ratio, depth - 1, ang, ratio, (hue0 + 5) % 360);
  pop();

  push();
  rotate(-ang);
  stroke((hue0 + 10) % 360, getStrokeSat(), getStrokeBri(), getStrokeAlpha());
  branchFractal(len * ratio, depth - 1, ang, ratio, (hue0 + 10) % 360);
  pop();
}

// helpers to keep stroke style consistent
function getStrokeSat(){ // treble = sat
  return 55 + map(fft.getEnergy(4000,12000),0,255,0,25);
}
function getStrokeBri(){ //brightness = bass
  return 85 + map(fft.getEnergy(20,140),0,255,0,10);
}
function getStrokeAlpha(){ // opacity = detected beat
  return 55 + (beatHold>0 ? 20 : 0); 
}

// particles on very low end freq
function spawnParticles(n){ //mapped to bass above
  for (let i=0;i<n;i++){
    particles.push({
      x: width/2, 
      y: height/2,
      ang: random(TWO_PI),
      vel: random(2,6),
      life: random(40,90), //random number of frames that the particle exists, between 40 and 90)
      hue: (hueBase + random(-20,20))%360
    });
  }
}

//manipulate the current particles each frame
function updateParticles(){
  for (let i = particles.length-1; i>=0; i--){ //iterate backwards
    const p = particles[i];
    p.x += cos(p.ang) * p.vel; //move x
    p.y += sin(p.ang) * p.vel; // move y
    p.vel *= 0.985; // decrease speed
    p.life--; // decrement existence, when == 0 particle dies
    fill(p.hue, 80, 100, map(p.life,0,90,0,80)); // opacity is mapped to life
    ellipse(p.x, p.y, 6, 6);
    if (p.life <= 0) particles.splice(i,1); // kill @ life=0
  }
}

function updateLasers() {
  // compute a smoothed energy and map to a visible length
  for (const l of lasers) { //reads from array declared at top
    const e = fft.getEnergy(l.f1, l.f2) / 255; // get amplitude and nomralise
    l.smooth = lerp(l.smooth, e, 0.2); // smooth with previous value to reduce jittering (trouble)
    const shaped = pow(l.smooth, 0.8); //balance so low frequencies arent tiny
    l.len = map(shaped, 0, 1, 40, width * 0.45); //used the smoothed amp to determine length
  }
}

function drawLasers() {
  //two origins at the top corners
  const originL = createVector(0, 0); // top left
  const originR = createVector(W, 0); // top right
  const center = createVector(width * 0.5,  height * 0.55); // target point

  //aim directions from origins to the center atan2 is used cuz atan1 only checks between +-90deg
  const aimL = atan2(center.y - originL.y, center.x - originL.x);
  const aimR = atan2(center.y - originR.y, center.x - originR.x);

  push();
  blendMode(ADD);

  for (let i = 0; i < lasers.length; i++) {
    const laser = lasers[i];
    //aim and position dependant on the side
    const origin = (laser.side === 'left') ? originL : originR; // origin calc for reference
    const aim = (laser.side === 'left') ? aimL    : aimR; //aim direction
    
    const t = (laser.row) / max(1, laserCount - 1); //normalised range to help vary angle

    //determine direction
    const baseAngle = lerp(aim - laserSpread, aim + laserSpread, t);
    const wobble = sin(frameCount * 0.03 + laser.row * 0.7) * radians(2.0); //calculate wobble and assign different phase for                                                                                       variation
    const ang = baseAngle + wobble;

    // end point calculations
    const dir  = p5.Vector.fromAngle(ang); //convert to vector based on length
    const endX = origin.x + dir.x * laser.len; //for laser + glow shape calc
    const endY = origin.y + dir.y * laser.len; // for laser + glow shape calc

    const beamWidth = lerp(3, 16, constrain(laser.smooth, 0, 1)); //beam scales with amp
    const halfCore = max(1, beamWidth * 0.22); //half the thickness of inner beam
    const halfGlow = beamWidth; //glow effect around the core of laser

    //calculate perpendicular direction for the glow
    const perp = p5.Vector.fromAngle(ang + HALF_PI);

    //colour
    const hue0 = (hueBase + laser.row * (360 / laserCount)) % 360; // hue shifts per laser
    const bri = 65 + laser.smooth * 35 + (beatHold > 0 ? 10 : 0); // brightness is mapped to beat
    const sat = 70;

    // laser glow
    noStroke();
    fill(hue0, sat, bri, 32);
    beginShape(); // quadrilaterals around the lasers
      vertex(origin.x - perp.x * (halfGlow * 0.25), origin.y - perp.y * (halfGlow * 0.25)); //left origin
      vertex(origin.x + perp.x * (halfGlow * 0.25), origin.y + perp.y * (halfGlow * 0.25)); //right origin
      //times by 0.25 to give it a wedge like shape, where the width of the glow expands dependent on length
      vertex(endX + perp.x * halfGlow, endY + perp.y * halfGlow); // right end
      vertex(endX- perp.x * halfGlow, endY - perp.y * halfGlow); // left end
    endShape(CLOSE);

    // inner laser beam
    stroke(hue0, sat, bri, 100);
    strokeWeight(max(2, halfCore));
    line(origin.x, origin.y, endX, endY); // inner more focused beam
  }

  blendMode(BLEND);
  pop();
}

function drawCentered(msg){ 
  fill(0,0,50); textAlign(CENTER,CENTER); 
  textSize(16); 
  text(msg,width/2,height/2); }


function keyPressed(){
  if (key===' ') togglePlay();
  if (key==='1'){ 
    mode='Fluid'; modeSelect.value('Fluid'); 
  }
  if (key==='2'){ 
    mode='Bars'; modeSelect.value('Bars'); 
  }
}
