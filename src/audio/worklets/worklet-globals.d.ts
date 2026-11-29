// Ambient types for AudioWorkletGlobalScope, which lib.dom.d.ts does not declare.

interface AudioWorkletProcessorImpl {
  readonly port: MessagePort;
  process(inputs: Float32Array[][], outputs: Float32Array[][], parameters: Record<string, Float32Array>): boolean;
}

declare const AudioWorkletProcessor: {
  prototype: AudioWorkletProcessorImpl;
  new (options?: AudioWorkletNodeOptions): AudioWorkletProcessorImpl;
};

interface AudioWorkletProcessorConstructor {
  new (options?: AudioWorkletNodeOptions): AudioWorkletProcessorImpl;
  parameterDescriptors?: ReadonlyArray<AudioParamDescriptor>;
}

declare function registerProcessor(name: string, processorCtor: AudioWorkletProcessorConstructor): void;

/** Sample rate of the owning BaseAudioContext. */
declare const sampleRate: number;
/** Frame position of the current render quantum. */
declare const currentFrame: number;
/** Context time at the start of the current render quantum. */
declare const currentTime: number;
