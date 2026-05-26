export class AudioSynth {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;

  init() {
    if (this.ctx) return;
    try {
      this.ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.setValueAtTime(0.2, this.ctx.currentTime); // keep volume moderate
      this.masterGain.connect(this.ctx.destination);
    } catch (e) {
      console.warn("Web Audio API not supported", e);
    }
  }

  private resume() {
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume();
    }
  }

  play(type: string) {
    this.init();
    this.resume();
    if (!this.ctx || !this.masterGain) return;

    const t = this.ctx.currentTime;

    switch (type) {
      case "shoot": {
        // High pitch to low pitch short sine sweep
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        
        osc.type = "sawtooth";
        osc.frequency.setValueAtTime(800, t);
        osc.frequency.exponentialRampToValueAtTime(100, t + 0.12);
        
        gain.gain.setValueAtTime(0.6, t);
        gain.gain.exponentialRampToValueAtTime(0.01, t + 0.12);
        
        osc.connect(gain);
        gain.connect(this.masterGain);
        
        osc.start(t);
        osc.stop(t + 0.13);
        break;
      }
      
      case "zap": {
        // High pitch laser squeal (for Tesla Coil)
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        
        osc.type = "triangle";
        osc.frequency.setValueAtTime(2000, t);
        osc.frequency.linearRampToValueAtTime(300, t + 0.2);
        
        gain.gain.setValueAtTime(0.7, t);
        gain.gain.exponentialRampToValueAtTime(0.01, t + 0.25);
        
        osc.connect(gain);
        gain.connect(this.masterGain);
        
        osc.start(t);
        osc.stop(t + 0.26);
        break;
      }
      
      case "strike":
      case "explosion": {
        // Deep rumble with noise
        const osc = this.ctx.createOscillator();
        const noiseNode = this.createNoiseNode();
        const gain = this.ctx.createGain();
        
        osc.type = "sine";
        osc.frequency.setValueAtTime(90, t);
        osc.frequency.exponentialRampToValueAtTime(20, t + 0.6);
        
        gain.gain.setValueAtTime(1.0, t);
        gain.gain.exponentialRampToValueAtTime(0.01, t + 0.7);
        
        osc.connect(gain);
        if (noiseNode) {
          const filter = this.ctx.createBiquadFilter();
          filter.type = "lowpass";
          filter.frequency.setValueAtTime(300, t);
          filter.frequency.exponentialRampToValueAtTime(20, t + 0.6);
          noiseNode.connect(filter);
          filter.connect(gain);
          noiseNode.start(t);
          noiseNode.stop(t + 0.7);
        }
        
        gain.connect(this.masterGain);
        osc.start(t);
        osc.stop(t + 0.7);
        break;
      }
      
      case "beacon": {
        // Double electronic beep
        this.playBeep(660, 0.08, t);
        this.playBeep(880, 0.08, t + 0.1);
        break;
      }
      
      case "reload": {
        // Mechanical double clicking clicks
        this.playBeep(400, 0.04, t);
        this.playBeep(400, 0.04, t + 0.08);
        this.playBeep(600, 0.06, t + 0.16);
        break;
      }
      
      case "levelup": {
        // Uplifting ascending major arpeggio
        const notes = [261.63, 329.63, 392.00, 523.25, 659.25, 783.99, 1046.50];
        notes.forEach((f, idx) => {
          this.playBeep(f, 0.12, t + idx * 0.06, "triangle");
        });
        break;
      }
      
      case "died": {
        // Descending dissonant sad beep
        this.playBeep(220, 0.25, t, "sawtooth");
        this.playBeep(207.65, 0.25, t + 0.15, "sawtooth");
        this.playBeep(196.00, 0.4, t + 0.3, "sawtooth");
        break;
      }
      
      case "victory": {
        // Inspiring major fanfare
        const notes = [523.25, 523.25, 523.25, 523.25, 659.25, 587.33, 659.25, 783.99, 1046.50];
        const times = [0, 0.12, 0.24, 0.36, 0.48, 0.72, 0.84, 0.96, 1.2];
        notes.forEach((f, idx) => {
          this.playBeep(f, 0.2, t + times[idx], "triangle");
        });
        break;
      }
    }
  }

  private playBeep(freq: number, duration: number, time: number, type: OscillatorType = "sine") {
    if (!this.ctx || !this.masterGain) return;
    
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    
    osc.type = type;
    osc.frequency.setValueAtTime(freq, time);
    
    gain.gain.setValueAtTime(0.4, time);
    gain.gain.exponentialRampToValueAtTime(0.01, time + duration);
    
    osc.connect(gain);
    gain.connect(this.masterGain);
    
    osc.start(time);
    osc.stop(time + duration + 0.02);
  }

  private createNoiseNode(): AudioBufferSourceNode | null {
    if (!this.ctx) return null;
    
    const bufferSize = this.ctx.sampleRate * 2.0; // 2 seconds of noise
    const buffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    
    for (let i = 0; i < bufferSize; i++) {
      data[i] = Math.random() * 2.0 - 1.0;
    }
    
    const noise = this.ctx.createBufferSource();
    noise.buffer = buffer;
    noise.loop = false;
    return noise;
  }
}
