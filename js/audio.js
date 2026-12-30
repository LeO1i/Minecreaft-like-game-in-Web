(() => {
  const game=window.VoxelCraft;
  const key='voxelcraft.muted.v1';
  const soft=id=>['Grass','Dirt','Sand','Snow','Leaves'].includes(game.blocks?.[id]?.name);

  class AudioEngine {
    /** @param {{contextFactory?:()=>AudioContext, window?:Window & typeof globalThis}} options */
    constructor({contextFactory,window:host=window}={}) {
      this.host=host;
      this.contextFactory=contextFactory;
      this.muted=this.paused=this.disposed=false;
      this.rainLevel=0;
      try { this.muted=host.localStorage?.getItem(key)==='true'; } catch { /* private browsing */ }
    }

    /** Called from a user gesture. No audio resources are needed before this. */
    unlock() {
      if (this.muted || this.disposed) return;
      try {
        if (!this.context) {
          const Context=this.host.AudioContext || this.host.webkitAudioContext;
          if (!Context && !this.contextFactory) return;
          const ctx=this.contextFactory ? this.contextFactory() : new Context();
          this.context=ctx;
          this.master=ctx.createGain();
          this.master.connect(ctx.destination);
          this.buffer=ctx.createBuffer(1,ctx.sampleRate*2,ctx.sampleRate);
          const samples=this.buffer.getChannelData(0);
          for (let i=0;i<samples.length;i++) samples[i]=Math.random()*2-1;
          this.mix();
        }
        if (this.context.state==='suspended') this.context.resume()?.catch(()=>{});
      } catch { this.dispose(); }
    }

    isMuted() { return this.muted; }
    toggleMute() { return this.setMuted(!this.muted); }
    setMuted(muted) {
      this.muted=!!muted;
      try { this.host.localStorage?.setItem(key,String(this.muted)); } catch { /* session only */ }
      this.mix();
      return this.muted;
    }
    pause() { this.paused=true; this.mix(); }
    resume() { this.paused=false; this.mix(); }
    dispose() {
      this.disposed=true;
      this.rain?.stop();
      this.master?.disconnect?.();
      this.context?.close?.()?.catch(()=>{});
      this.context=this.buffer=this.master=this.rain=this.rainGain=null;
    }
    get active() { return !!this.context && !this.muted && !this.paused; }
    mix() {
      if (!this.context) return;
      const t=this.context.currentTime;
      this.master.gain.setTargetAtTime(this.active ? .7 : 0,t,.008);
      this.rainGain?.gain.setTargetAtTime(this.active ? this.rainLevel : 0,t,.18);
    }

    /** @param {{intensity:number}} weather */
    updateAmbience(weather,{underwater=false,underRoof=false}={}) {
      const level=.12*Math.max(0,Math.min(1,weather.intensity))*(underwater ? .08 : underRoof ? .28 : 1);
      if (!this.active) return;
      if (!this.rain && level>0) {
        const ctx=this.context;
        this.rain=ctx.createBufferSource();
        this.rain.buffer=this.buffer;
        this.rain.loop=true;
        this.rainGain=ctx.createGain();
        this.rainGain.gain.value=0;
        this.rain.connect(this.rainGain);
        this.rainGain.connect(this.master);
        this.rain.start();
      }
      if (level!==this.rainLevel) { this.rainLevel=level; this.mix(); }
    }

    /** A short sine sweep or filtered noise burst. Frequencies in Hz, times in seconds.
     * @param {'bandpass'|'lowpass'|'sine'} kind */
    burst(kind,start,end,duration,volume,delay=0) {
      if (!this.active) return;
      const ctx=this.context, t=ctx.currentTime+delay;
      const gain=ctx.createGain();
      let source,frequency;
      if (kind==='sine') {
        source=ctx.createOscillator();
        frequency=source.frequency;
        source.connect(gain);
      } else {
        source=ctx.createBufferSource();
        source.buffer=this.buffer;
        const filter=ctx.createBiquadFilter();
        filter.type=kind;
        frequency=filter.frequency;
        source.connect(filter);
        filter.connect(gain);
      }
      frequency.setValueAtTime(start,t);
      frequency.exponentialRampToValueAtTime(end,t+duration);
      gain.gain.setValueAtTime(0,t);
      gain.gain.linearRampToValueAtTime(volume,t+duration*.08);
      gain.gain.exponentialRampToValueAtTime(.0001,t+duration);
      gain.connect(this.master);
      source.start(t);
      source.stop(t+duration);
    }
    playFootstep(id) { this.burst('lowpass',soft(id)?520:1900,120,.14,.19); }
    playBlockBreak(id) {
      this.burst('bandpass',soft(id)?1500:3500,320,.24,.38);
      this.burst('sine',145,48,.15,.12);
    }
    playBlockPlace(id) {
      this.burst('lowpass',soft(id)?820:1550,260,.12,.28);
      this.burst('sine',75,155,.09,.1);
    }
    playSwing() { this.burst('bandpass',1900,300,.18,.12); }
    playBow() {
      this.burst('sine',410,105,.16,.12);
      this.burst('bandpass',4200,850,.21,.2);
    }
    playFuse() { this.burst('bandpass',2800,7600,1.5,.32); }
    playPortal() {
      this.burst('bandpass',180,2400,1.1,.32);
      this.burst('sine',85,410,.85,.13);
    }
    playFireball() { this.burst('bandpass',3200,190,.42,.45); }
    playTeleport() {
      this.burst('sine',1300,110,.16,.12);
      this.burst('bandpass',340,4100,.22,.26,.08);
    }
    playDragon() {
      this.burst('lowpass',1500,70,1.9,.85);
      this.burst('sine',154,34,1.6,.32,.12);
    }
    playExplosion() {
      this.burst('lowpass',3500,65,.8,.95);
      this.burst('sine',130,32,.45,.43);
    }
    playHit(critical=false) {
      this.burst('lowpass',2400,90,.16,.42);
      this.burst('sine',165,50,.11,.18);
      if (critical) this.burst('sine',1320,660,.075,.09);
    }
    playHurt() { this.burst('sine',105,38,.28,.22); }
    playEat() { for (const delay of [0,.13]) this.burst('bandpass',3200,640,.12,.26,delay); }
    playPickup() {
      this.burst('sine',680,800,.085,.07);
      this.burst('sine',980,1200,.11,.06,.06);
    }
    playSplash() { this.burst('bandpass',580,2700,.43,.32); }
    playThunder() { this.burst('lowpass',380,55,1.4,.85); }
  }
  game.AudioEngine=AudioEngine;
})();
