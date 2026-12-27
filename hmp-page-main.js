(()=>{const embeddedAssets={"wasm/core.wasm":"AGFzbQEAAAABUAxgAXwBfGACfHwBfGADf39/AX9gAAF/YAh/f39/f3x8fABgCH9/f39/f3x8AGAEf39/fwF/YAJ/fwF/YAF/AX9gBH9/f38AYAAAYAN/f38AAjEEBG1hdGgFbG9nMTAAAARtYXRoA3BvdwABBG1hdGgDc2luAAADZW52Bm1lbXNldAACAxMSAwQFAgYCBwgDAwIHAwMJCgsIBQMBAAMGCAF/AUGg2AgLB/ABEgZtZW1vcnkCAAloZWFwX2Jhc2UABAV2b2ljZQAFB2VmZmVjdHMABghtZXZfbmV4dAAHCm1ldl91bnBhY2sACAhtZXZfc29ydAAJCW1pZGlfaW5pdAAKDW1pZGlfZGl2aXNpb24ADAttaWRpX2Zvcm1hdAAND21pZGlfYmF0Y2hfbWFzawAOCm1pZGlfYmF0Y2gADw1taWRpX3Byb2dyZXNzABAKbWlkaV9ieXRlcwARB3BjbV9taXgAEg9tZXZfYmxvY2tfcmVzZXQAEw5tZXZfYmxvY2tfbm90ZQAUD21ldl9ibG9ja19mbHVzaAAVCtw+EggAQaDYiIAAC54TCAF/AXwBfwh8AX4BfAF/AXwCQCACKwM4RAAAAAAAAAAAYQ0AIAIrA1hEAAAAAAAAAABlDQAgBEUNACACQThqIQhEAAAAAAAA8D8gAisD4AGjIQkgAkEYaiEKIAdEuB6F61G4zj+iIQsgAbghDEEAIQEDQAJAAkAgAisD6AFEAAAAAAAAAABiDQAgAisDCCENDAELIAIrAwghDSACKwPwAUQAAAAAAADwP2ENACANIAIrA2AgAisDaKBEmpmZmZmZuT+gZEUNACACIA05AxAgAkKAgICAgICA+D83A/ABCyACIAkgDaAiDjkDCCACKwNAIAWiIQ0gAisDmAEhDwJAAkAgAisDsAJEAAAAAAAAAABiDQAgAisDuAJEAAAAAAAAAABhDQELAkACQCACKwPwAUQAAAAAAADwP2INACACKwOgAiEQIBBEAAAAAAAAJEAgEBCAgICAAEQAAAAAAAA0QKJEAAAAAAAAWcCgIAIrA6gCo0QAAAAAAAA0QKMgDiACKwMQoaIQgYCAgACiIRAMAQsCQCAOIAIrA4ACIhBjRQ0ARAAAAAAAAAAAIRAMAQsCQCAOIBAgAisDiAIiEaAiEmNFDQAgDiAQoSARoyEQDAELAkAgDiASIAIrA5ACoCIRY0UNAEQAAAAAAADwPyEQDAELIAIrA6ACIRAgDiARIAIrA5gCoGNFDQBEAAAAAAAAJEAgDiARoSAQEICAgIAARAAAAAAAADRAoiACKwOYAqNEAAAAAAAANECjohCBgICAACEQCyANRAAAAAAAAABAIBAgAisDsAKiEIGAgIAAoiENIA9EAAAAAAAAAEAgECACKwO4AqIQgYCAgACiIQ8LAkAgAisDSCIQRAAAAAAAAAAAYQ0AIA4gAisDuAEiEWRFDQAgD0QAAAAAAAAAQCAQIA4gEaEgAisDsAGiEIKAgIAAohCBgICAAKIhDwsCQCACKwOoASIQRAAAAAAAAAAAYQ0AIA4gAisDuAEiEWRFDQAgDUQAAAAAAAAAQCAQIA4gEaEgAisDsAGiEIKAgIAAohCBgICAAKIhDQsCQCACKwPAASIQRAAAAAAAAAAAYQ0AIA4gAisD0AEiEWRFDQAgDUQAAAAAAAAAQCAQIA4gEaEgAisDyAGiEIKAgIAAohCBgICAAKIhDQsCQCAHRAAAAAAAAAAAYQ0AIA1EAAAAAAAAAEAgCyAORBgtRFT7ITlAohCCgICAAKIQgYCAgACiIQ0LIAIgDSACKwMAoCINOQMAAkACQCANIAIrA1AiEGRFDQAgDSAQoSACKwNYIhGjIhJEAAAAopQabUJkDQECQAJAIBJEAAAAAAAAkEBkRQ0AAkACQCASRAAAAAAAAPBDYyASRAAAAAAAAAAAZnFFDQAgErEhEwwBC0IAIRMLIA0gEiATumStIBN8uiARoqEhDQwBCwNAIA0gEaEiDSAQZA0ACwsgAiANOQMACyANRAAAAAAAAAAAYw0AIA1EAAAAAAAA8D+gIAxmDQACQAJAAkAgAisD8AEiDUQAAAAAAADwP2ENAAJAAkAgDiACKwNgIhBjRQ0ARAAAAAAAAAAAIRAgD0QAAAAAAAAAAGVFDQEgAUEBaiIBIARJDQYMBwsCQCAOIBAgAisDaCIRoCISY0UNACAOIBChIAIrA5ABIBGjIAaioiEQDAELAkAgDiASIAIrA3CgIhBjRQ0AIAIrA5ABIAaiIRAMAQsgAisDkAEhEQJAIA4gECACKwN4IhKgY0UNAEQAAAAAAAAAACEUIBEgBqIhEQJAIA4gEKEgAisDgAEgEqNEAAAAAAAANMCjokQAAACAwHZKQaJEAACAP4n3z0GgIhBEAAAAAAAAAABjDQBEnHUAiDzkN34hFCAQRAAAwP//+99BZA0AAkACQCAQRAAAAAAAAPBBYyAQRAAAAAAAAAAAZnFFDQAgEKshFQwBC0EAIRULIBWtQiCGvyEUCyARIBSiIRAMAQsgEUQAAAAAAAAkQCACKwOAAUQAAAAAAAA0wKMQgYCAgACiIAaiIRAgAisD8AEhDQsgCiAQOQMAIA1EAAAAAAAAAEBiDQICQCAPRAAAAAAAAAAAZA0AIA4gAisDYGZFDQMLAkAgAisD6AFEAAAAAAAAAABhDQAgDiACKwNgIAIrA2igZkUNAwsgAiAOOQMQIAJCgICAgICAgPg/NwPwAQJAIA5EAAAAAAAA8D9jRQ0AIAohFQwCCyAKIRUgAisD+AFEAAAAAAAAOEBjDQEMAgtEAAAAAAAAAAAhDSACKwMYIRECQEQAAAAAAAAcwCACKwOIAaMgDiACKwMQoaJEAAAAgMB2SkGiRAAAgD+J989BoCIQRAAAAAAAAAAAYw0ARJx1AIg85Dd+IQ0gEEQAAMD///vfQWQNAAJAAkAgEEQAAAAAAADwQWMgEEQAAAAAAAAAAGZxRQ0AIBCrIRUMAQtBACEVCyAVrUIghr8hDQsgCCEVIBEgDaIiEETxaOOItfjkPmNFDQELIBVCADcDAAsCQCACKwPYAUQAAAAAAAAAAGENACAOIAIrA7gBIg1kRQ0AIA4gDaEgAisDsAGiEIKAgIAAIg1EAAAAAAAAAABjRQ0ARAAAAAAAAAAAIQ4CQCANIAIrA9gBokQAAAAAAAA0QKNEAAAAgMB2SkGiRAAAgD+J989BoCINRAAAAAAAAAAAYw0ARJx1AIg85Dd+IQ4gDUQAAMD///vfQWQNAAJAAkAgDUQAAAAAAADwQWMgDUQAAAAAAAAAAGZxRQ0AIA2rIRUMAQtBACEVCyAVrUIghr8hDgsgECAOoiEQCwJAAkAgAisDACINRAAAAAAAAPBBYyANRAAAAAAAAAAAZnFFDQAgDashFQwBC0EAIRULIA0gFbihIg0gACAVQQF0aiIVQQJqLgEAt6IgFS4BALcgDUQAAAAAAADwv6CioSENAkAgD0QAAAAAAAAAAGRFDQAgAiACKwMoIhI5AzAgAiACKwMgIhQ5AyggAiANIBQgAisD4AEiDkQAAAAAAAAgwKIgDqIgD0QYLURU+yEZQKIiESARIBGgIg+ioCARIBGiIhEgDkQAAAAAAAAQQKIgDqIiFiAPIA6iIAIrA6ABoyIPoKAiDqOioSASIBEgFiAPoaAgDqOioSIPOQMgIBIgESAOoyINoiANIA+iIBQgDSANoKKgoCENCyADIAFBA3RqIhUgFSsDACAQIA2iRAAAAAAAAAA+oqA5AwAgCCsDAEQAAAAAAAAAAGENAiABQQFqIgEgBEkNAQwCCwsgCEIANwMACwvvAQUBfwJ8A38BfAF/IARBCm4hCAJAIAFFDQAgBEGYEW64IQkgBLghCgNAIAIgBUEBaiAEcCIFQQN0IgtqIgwgACsDADkDACAFIARqIQ0CQAJAIAW4RG8Sg8DKISlAoiAKoxCCgICAAEQAAAAAAADwP6AgCaIiDkQAAAAAAADwQWMgDkQAAAAAAAAAAGZxRQ0AIA6rIQ8MAQtBACEPCyADIAtqIAYgAiANIA9rIARwQQN0aisDAKIgDCsDAKAiDjkDACAAIAcgAyANIAhrIARwQQN0aisDAKIgDqA5AwAgAEEIaiEAIAFBf2oiAQ0ACwsLUAIBfwF+QX8hAwJAIAEgAkkNACABIAJrQRBJDQAgACACaikACCIEIAJBEGqtVA0AIAQgAa1WDQAgBKdBfyAEIAKtfUJwfEIDglAbIQMLIAMLXAECf0EAIQQCQCABQQJqIAJPDQBBACEEA0AgAyAAIAFqIgUvAAAgBUECai0AAEEQdHI2AgAgA0EEaiEDIARBAWohBCABQQVqIQUgAUEDaiEBIAUgAkkNAAsLIAQL0AUBCH8jgICAgABBgDBrIgMkgICAgABBACEEIANBgCBqQQBBgBAQg4CAgAAaIANBgBBqQQBBgBAQg4CAgAAaIANBAEGAEBCDgICAACEFQQAhAwJAIAFFDQBBACEDA0ACQAJAIAAoAgAiBkHgAXFBgAFHDQAgBkEIdiIHIAZBEHYiCHJBgAFxDQAgBkEHdEGAD3EgB0H/AXFqIQcCQCAIQf8BcSIJDQAgBUGAIGogB2ogBjoAAAwCCyAJIAVBgBBqIAdqIgotAABNDQEgCiAIOgAAIAUgB2ogBjoAAAwBCyACIANBAnRqIAY2AgAgA0EBaiEDCyAAQQRqIQAgAUF/aiIBDQALCyAFQYAgaiEGA0ACQCAGLQAAIgBFDQAgAiADQQJ0aiAEQYD8AXEgAHI2AgAgA0EBaiEDCwJAIAZBAWotAAAiAEUNACACIANBAnRqIARBgAJqQYD+AXEgAHI2AgAgA0EBaiEDCyAGQQJqIQYgBEGABGoiBEGAgCBHDQALQQAhAEEAIQYDQAJAIAVBgBBqIAZqLQAAIgRFDQACQCAEQX9qQfcASw0AIARBr39qQf8BcUEnSw0BCyACIANBAnRqIABBgP4BcSAFIAZqLQAAciAEQRB0cjYCACADQQFqIQMLIABBgAJqIQAgBkEBaiIGQYAQRw0AC0EAIQRBACEGA0ACQCAFQYAQaiAGai0AACIAQVdqQf8BcUEnSw0AIAIgA0ECdGogBEGA/gFxIAUgBmotAAByIABBEHRyNgIAIANBAWohAwsgBEGAAmohBCAGQQFqIgZBgBBHDQALQQAhBEEAIQYDQAJAIAVBgBBqIAZqLQAAIgBBf2pB/wFxQSdLDQAgAiADQQJ0aiAEQYD+AXEgBSAGai0AAHIgAEEQdHI2AgAgA0EBaiEDCyAEQYACaiEEIAZBAWoiBkGAEEcNAAsgBUGAMGokgICAgAAgAwuYBgIJfwJ8QQAgADYCgIiAgABBAEEAOgCEiICAAEEAQQA2AoiIgIAAQX8hAgJAIAFBDkkNACAAKAAAIgNBGHQgA0GA/gNxQQh0ciADQQh2QYD+A3EgA0EYdnJyQeTQ0eoERw0AQQAgAC0ACEEIdCAALQAJciIENgKMiICAAEEAIAAtAApBCHQiBSAALQALIgZyIgc2ApCIgIAAQQAgAC0ADEEIdCAALQANciIINgKUiICAAEF+IQIgACgABCIDQRh0IANBgP4DcUEIdHIgA0EIdkGA/gNxIANBGHZyciIDQQZJDQAgAyABQXhqSw0AIARBAUsNACAHQX9qQf8HSw0AIAhFDQACQCAEDQAgB0EBRw0BCyAFIAZyIQkgA0EIaiEFQQAhBkEAIQMDQEF9IQIgASAFSQ0BIAEgBWtBCEkNASAAIAVqIggoAAAiBEEYdCAEQYD+A3FBCHRyIARBCHZBgP4DcSAEQRh2cnJB6+TR6gRHDQECQCAIKAAEIgJBGHQgAkGA/gNxQQh0ciACQQh2QYD+A3EgAkEYdnJyIgggASAFQQhqIgRrTQ0AQXwPCyAGQQZ0IgJBtIiAgABqQgA3AgAgAkGwiICAAGogBDYCACACQaiIgIAAakIANwMAIAJBpIiAgABqIAggBGoiBTYCACACQaCIgIAAaiIIIAQ2AgAgAkG8iICAAGpCADcCACACQcSIgIAAakIANwIAIAJBzIiAgABqQgA3AgAgAkHUiICAAGpCADcCACACQdyIgIAAakEANgIAAkAgCBCLgICAAA0AQXsPCwJAIAgoAgwNAEEAIQRBACADQQFqIgo2AoiIgIAAAkAgA0UNACACQbiIgIAAaisDACELA0ACQCALIANBf2oiCEEBdiIEQQJ0QaCIhIAAaigCACICQQZ0QbiIgIAAaisDACIMYw0AIAIgBk0gCyAMYnJFDQAgAyEEDAILIANBAnRBoIiEgABqIAI2AgAgBCEDIAhBAUsNAAsLIARBAnRBoIiEgABqIAY2AgAgCiEDCyAGQQFqIgYgCUcNAAsgByECCyACC/oHAQl/AkAgACgCACIBIAAoAgQiAkkNACAAQQE2AgxBAQ8LQQAhA0EAKAKAiICAACEEIAAgAUEBaiIFNgIAIAQgAWosAAAiBkH/AHEhBwJAAkAgBkEATg0AIAUgAk8NASAAIAFBAmoiBjYCACAHQQd0IAQgBWosAAAiBUH/AHFyIQcCQCAFQX9MDQAgBiEFDAELIAYgAk8NASAAIAFBA2oiCDYCACAHQQd0IAQgBmosAAAiBUH/AHFyIQcCQCAFQX9MDQAgCCEFDAELIAggAk8NASAAIAFBBGoiBTYCAEEAIQMgBCAIaiwAACIBQQBIDQEgB0EHdCABQf8AcXIhBwtBACEDIAUgAk8NACAAIAVBAWoiCDYCACAAIAArAxggB7igOQMYQQAhAwJAAkAgBCAFaiwAACIGQQBIDQAgACAFNgIAIAAoAggiAQ0BDAILIAZB/wFxIQECQCAGQW9LDQAgACABNgIICyAIIQULIABCADcCNCAAIAE2AiAgAEKAAjcCLCAAQgA3AiRBACEDQQAhBgJAAkACQCABQZB+ag4QAQICAgICAgECAgICAgICAAILAkAgAiAFSw0AQQAPCyAAIAVBAWoiATYCACAAIAQgBWotAAAiBTYCLCAFQdEARiEGIAEhBQsgAEEANgI0IAUgAk8NASAAIAVBAWoiATYCACAAIAQgBWosAAAiCEH/AHEiBzYCNEEAIQMCQCAIQQBODQAgASACTw0CIAAgBUECaiIINgIAIAAgB0EHdCAEIAFqLAAAIgFB/wBxciIHNgI0AkAgAUF/TA0AIAghAQwBCyAIIAJPDQIgACAFQQNqIgk2AgAgACAHQQd0IAQgCGosAAAiAUH/AHFyIgc2AjQCQCABQX9MDQAgCSEBDAELIAkgAk8NAiAAIAVBBGoiATYCACAAIAdBB3QgBCAJaiwAACIFQf8AcXIiBzYCNEEAIQMgBUEASA0CC0EAIQMgByACIAFrSw0BIAAgATYCMAJAIAdBA0cgBkEBc3INACAAIAQgAWoiBS0AAEEQdCAFLQABQQh0ciAFLQACcjYCOAsgACABIAdqNgIAQQEPCwJAIAFB7wFLDQBBASEDAkBBAUECIAFB4AFxQcABRiIBGyACIAVrTQ0AQQAPCyAAIAVBAWoiBjYCACAAIAQgBWotAAAiAjYCJCACwCECAkAgAQ0AIAAgBUECajYCACAAIAQgBmosAAAiBUH/AXE2AiggBUF/SiEDC0EAIAMgAkEASBsPC0EAIQMgAUF+cUH0AUYNAEECIAFBfXFB8QFGIAFB8gFGGyIBIAIgBWtLDQAgACABNgI0IAAgBTYCMCAAIAUgAWo2AgBBASEDCyADCwsAQQAoApSIgIAACwsAQQAoAoyIgIAAC5gFBgZ/AXwBfwF8AX8BfEF/IQMCQEEALQCEiICAAA0AAkAgAQ0AQQAPC0EAIQNBACgCiIiAgAAiBEUNAEEAIQMDQEEAKAKgiISAACIFQQZ0IgZBoIiAgABqIQcCQAJAIAZBwIiAgABqKAIAIghB7wFLDQAgAiAIQQ9xdkEBcQ0AIAcoAiwhCAwBCyAHKwMYIQkgACADQdAAbGoiBiAIuDkDECAGIAW4OQMIIAYgCTkDACAGIAcoAiS4OQMYIAYgBygCKLg5AyAgBiAHKAIsIgi4OQMoIAYgBygCMLg5AzAgBiAHKAI0uDkDOCAGQgA3A0ggBiAHKAI4uDkDQCADQQFqIQMLAkACQAJAIAhBL0cNACAHQQE2AgwgByAHKAIENgIADAELAkAgBxCLgICAAA0AQQBBAToAhIiAgABBfw8LIAcoAgxFDQELQQAgBEF/aiIENgKIiICAAEEAIARBAnRBoIiEgABqKAIAIgU2AqCIhIAAIARFDQILQQAhBwJAIARBAUYNACAFQQZ0QbiIgIAAaisDACEJQQAhCEEBIQZBACEKA0ACQAJAIAhBAmoiByAESQ0AIAYhBwwBCyAHIAYgBiAHIAdBAnRBoIiEgABqKAIAIghBBnRBuIiAgABqKwMAIgsgBkECdEGgiISAAGooAgAiDEEGdEG4iICAAGorAwAiDWIbIAggDE8bIAsgDWMbIQcLAkAgB0ECdEGgiISAAGooAgAiBkEGdEG4iICAAGorAwAiCyAJYw0AIAYgBU8gCyAJYnJFDQAgCiEHDAILIApBAnRBoIiEgABqIAY2AgAgByEKIAdBAXQiCEEBciIGIARJDQALCyAHQQJ0QaCIhIAAaiAFNgIAIAMgAU8NASAEDQALCyADCxAAIAAgAUH//wMQjoCAgAAL8AEBBX9BACEAAkBBACgCkIiAgAAiAUUNACABQQNxIQICQAJAIAFBBE8NAEEAIQNBACEADAELIAFBfHEhBEEAIQNBoIiAgAAhAUEAIQADQCABKAIAIABqIAFBwABqKAIAaiABQYABaigCAGogAUHAAWooAgBqIAFBEGooAgAgAUHQAGooAgBqIAFBkAFqKAIAaiABQdABaigCAGprIQAgAUGAAmohASAEIANBBGoiA0cNAAsLIAJFDQAgA0EGdEGgiICAAGohAQNAIAEoAgAgAGogAUEQaigCAGshACABQcAAaiEBIAJBf2oiAg0ACwsgAAvzAQEFf0EAIQACQEEAKAKQiICAACIBRQ0AIAFBA3EhAgJAAkAgAUEETw0AQQAhA0EAIQAMAQsgAUF8cSEEQQAhA0GgiICAACEBQQAhAANAIAFBBGooAgAgAGogAUHEAGooAgBqIAFBhAFqKAIAaiABQcQBaigCAGogAUEQaigCACABQdAAaigCAGogAUGQAWooAgBqIAFB0AFqKAIAamshACABQYACaiEBIAQgA0EEaiIDRw0ACwsgAkUNACADQQZ0QbCIgIAAaiEBA0AgAUF0aigCACAAaiABKAIAayEAIAFBwABqIQEgAkF/aiICDQALCyAAC/gDAwd/AXwCfwJAIAJFDQACQCADRQ0AIAJBA3QhBCACQQR0IQUgAkEFdCEGIAJBGGwhByADQXxxIQggA0EDcSEJQQAhCgNARAAAAAAAAAAAIQtBACEMAkAgA0EESQ0ARAAAAAAAAAAAIQtBACEMIAAhDQNAIAsgDSsDAKAgDSAEaisDAKAgDSAFaisDAKAgDSAHaisDAKAhCyANIAZqIQ0gCCAMQQRqIgxHDQALCwJAIAlFDQAgACAEIAxsaiENIAkhDANAIAsgDSsDAKAhCyANIARqIQ0gDEF/aiIMDQALCwJAAkBEAAAAAAAA4MFEAADA////30EgC0QAAAAAAADgQaIiCyALRAAAwP///99BZBsiCyALRAAAAAAAAODBYxsiC5lEAAAAAAAA4EFjRQ0AIAuqIQ0MAQtBgICAgHghDQsgASAKQQJ0aiANQRB1skMAAAA4lDgCACAAQQhqIQAgCkEBaiIKIAJHDQAMAgsLIAJBB3EhDEEAIQQCQCACQQhJDQAgAkF4cSEFQQAhBCABIQ0DQCANQgA3AgAgDUEYakIANwIAIA1BEGpCADcCACANQQhqQgA3AgAgDUEgaiENIAUgBEEIaiIERw0ACwsgDEUNACABIARBAnRqIQ0DQCANQQA2AgAgDUEEaiENIAxBf2oiDA0ACwsLrwEBAX9BgHAhAANAIABBoMiEgABqQQA6AAAgAEGguISAAGpBADsBACAAQaDYhIAAakEAOgAAIABBociEgABqQQA6AAAgAEGh2ISAAGpBADoAACAAQaK4hIAAakEAOgAAIABBosiEgABqQQA6AAAgAEGi2ISAAGpBADoAACAAQaO4hIAAakEAOgAAIABBo8iEgABqQQA6AAAgAEGj2ISAAGpBADoAACAAQQRqIgANAAsLawEBfwJAIABB4H5qQWBJDQAgAiABckH/AEsNACAAQQd0QYAPcSABciEBAkACQCACDQBBoMiEgAAhAgwBCyABQaC4hIAAaiIDLQAAIAJPDQEgAyACOgAAQaCohIAAIQILIAIgAWogADoAAAsL6AQBBH9BoMiEgAAhAUEAIQJBACEDA0ACQCABLQAAIgRFDQAgACADQQJ0aiACQYD8AXEgBHI2AgAgA0EBaiEDCwJAIAFBAWotAAAiBEUNACAAIANBAnRqIAJBgAJqQYD+AXEgBHI2AgAgA0EBaiEDCyABQQJqIQEgAkGABGoiAkGAgCBHDQALQQAhAkEAIQEDQAJAIAFBoLiEgABqLQAAIgRB0QBJDQAgACADQQJ0aiACQYD+AXEgAUGgqISAAGotAAByIARBEHRyNgIAIANBAWohAwsgAkGAAmohAiABQQFqIgFBgBBHDQALQQAhAkEAIQEDQAJAIAFBoLiEgABqLQAAIgRBV2pB/wFxQSdLDQAgACADQQJ0aiACQYD+AXEgAUGgqISAAGotAAByIARBEHRyNgIAIANBAWohAwsgAkGAAmohAiABQQFqIgFBgBBHDQALQQAhAkEAIQEDQAJAIAFBoLiEgABqLQAAIgRBf2pB/wFxQSdLDQAgACADQQJ0aiACQYD+AXEgAUGgqISAAGotAAByIARBEHRyNgIAIANBAWohAwsgAkGAAmohAiABQQFqIgFBgBBHDQALQYBwIQEDQCABQaDIhIAAakEAOgAAIAFBoLiEgABqQQA7AQAgAUGg2ISAAGpBADoAACABQaHIhIAAakEAOgAAIAFBodiEgABqQQA6AAAgAUGiuISAAGpBADoAACABQaLIhIAAakEAOgAAIAFBotiEgABqQQA6AAAgAUGjuISAAGpBADoAACABQaPIhIAAakEAOgAAIAFBo9iEgABqQQA6AAAgAUEEaiIBDQALIAMLAKECBG5hbWUACgljb3JlLndhc20B+QEWAAZsb2d0ZW4BBXBvd2VyAgRzaW5lAwZtZW1zZXQECWhlYXBfYmFzZQUFdm9pY2UGB2VmZmVjdHMHCG1ldl9uZXh0CAptZXZfdW5wYWNrCQhtZXZfc29ydAoJbWlkaV9pbml0CwRuZXh0DA1taWRpX2RpdmlzaW9uDQttaWRpX2Zvcm1hdA4PbWlkaV9iYXRjaF9tYXNrDwptaWRpX2JhdGNoEA1taWRpX3Byb2dyZXNzEQptaWRpX2J5dGVzEgdwY21fbWl4Ew9tZXZfYmxvY2tfcmVzZXQUDm1ldl9ibG9ja19ub3RlFQ9tZXZfYmxvY2tfZmx1c2gHEgEAD19fc3RhY2tfcG9pbnRlcgB/CXByb2R1Y2VycwEMcHJvY2Vzc2VkLWJ5AQVjbGFuZ18xNy4wLjAgKGh0dHBzOi8vZ2l0aHViLmNvbS9zd2lmdGxhbmcvbGx2bS1wcm9qZWN0LmdpdCAxMDk5OWI2ZDAzNGZlMzE4ZjNkNTZjODNiZGRiNjU3MjU5M2E4YmIwKQBJD3RhcmdldF9mZWF0dXJlcwQrCm11bHRpdmFsdWUrD211dGFibGUtZ2xvYmFscysPcmVmZXJlbmNlLXR5cGVzKwhzaWduLWV4dA==","wasm/stft.wasm":"AGFzbQEAAAABDgFgCn9/f39/f39/f3wAAwIBAAUDAQACBg8CfwFBgIgEC38AQYCIBAsHIwMGbWVtb3J5AgAIc3RmdF9mZnQAAAtfX2hlYXBfYmFzZQMBCtAEAc0EAgp/BXwCQCACRQ0AIAJBf2ohCkEAIQtBACEMA0AgBiALQQN0Ig1qIAMgDEEDdGorAwAgACAMIAFqIApxQQJ0aioCALuiOQMAIAcgDWpCADcDACACIQ0gCyEOAkADQCAOIA1BAXYiD3MhCyANQQJJDQEgDiAPcSEQIA8hDSALIQ4gEA0ACwsgDEEBaiIMIAJHDQALIAJBAUYNAEECIREDQCARQQF2Ig1BASANQQFLGyESIBFBAnQhECARQQN0IQogAiARbiEDQQAhEyAGIQEgByEAA0AgASENIAAhDiASIQtBACEPA0AgDSAQaiIMIA0rAwAgDCsDACIUIAQgDyADbEEDdCIMaisDACIVoiAFIAxqKwMAIhYgDiAQaiIMKwMAIheioSIYoTkDACAMIA4rAwAgFCAWoiAVIBeioCIUoTkDACANIBggDSsDAKA5AwAgDiAUIA4rAwCgOQMAIA1BCGohDSAOQQhqIQ4gD0EBaiEPIAtBf2oiCw0ACyABIApqIQEgACAKaiEAIBMgEWoiEyACSQ0ACyARQQF0IhEgAk0NAAsLIAggBisDACIUIBSiIAcrAwAiFCAUoqCfIAmiRAAAAAAAAOA/orY4AgACQCACQQJJDQAgAkEBdiENIAZBCGohDiAHQQhqIQ8gCEEEaiELA0AgC0QAAAAAAADgP0QAAAAAAADwPyANQQFGGyAOKwMAIhQgFKIgDysDACIUIBSioJ8gCaKitjgCACAOQQhqIQ4gD0EIaiEPIAtBBGohCyANQX9qIg0NAAsLCwAyBG5hbWUACglzdGZ0Lndhc20BCwEACHN0ZnRfZmZ0BxIBAA9fX3N0YWNrX3BvaW50ZXIAfwlwcm9kdWNlcnMBDHByb2Nlc3NlZC1ieQEFY2xhbmdfMTcuMC4wIChodHRwczovL2dpdGh1Yi5jb20vc3dpZnRsYW5nL2xsdm0tcHJvamVjdC5naXQgMTA5OTliNmQwMzRmZTMxOGYzZDU2YzgzYmRkYjY1NzI1OTNhOGJiMCkASQ90YXJnZXRfZmVhdHVyZXMEKwptdWx0aXZhbHVlKw9tdXRhYmxlLWdsb2JhbHMrD3JlZmVyZW5jZS10eXBlcysIc2lnbi1leHQ=","wasm/noise.wasm":"AGFzbQEAAAABCwFgB39/f39/f38AAwIBAAUDAQACBg8CfwFBgIgEC38AQYCIBAsHJAMGbWVtb3J5AgAJbm9pc2VfZmZ0AAALX19oZWFwX2Jhc2UDAQr1BQHyBQQEfwJ9CH8DfQJAIAVFDQBBACEHIAAhCCABIQkDQAJAIAQoAgAiCiAHTQ0AIAkqAgAhCyAIKgIAIQwgCCAAIApBAnQiCmoiDSoCADgCACAJIAEgCmoiCioCADgCACANIAw4AgAgCiALOAIACyAIQQRqIQggCUEEaiEJIARBBGohBCAFIAdBAWoiB0cNAAsCQCAFQQFGDQACQCAGRQ0AQQIhDgNAIA5BAXYiBEEBIARBAUsbIQ8gDkEBdCEKIA5BAnQhECAFIA5uIRFBACESIAAhEyABIRQDQCATIQQgFCEHIA8hCUEAIQgDQCAEIApqIg0gBCoCACANKgIAIgsgAiAIIBFsQQJ0Ig1qKgIAIgyUIAMgDWoqAgAiFSAHIApqIg0qAgAiFpSSIheTOAIAIA0gByoCACAMIBaUIAsgFZSTIguTOAIAIAQgFyAEKgIAkjgCACAHIAsgByoCAJI4AgAgBEEEaiEEIAdBBGohByAIQQFqIQggCUF/aiIJDQALIBMgEGohEyAUIBBqIRQgEiAOaiISIAVJDQALIAohDiAKIAVNDQAMAgsLQQIhDgNAIA5BAXYiBEEBIARBAUsbIQ8gDkEBdCEKIA5BAnQhECAFIA5uIRFBACESIAAhEyABIRQDQCATIQQgFCEHIA8hCUEAIQgDQCAEIApqIg0gBCoCACANKgIAIgsgAiAIIBFsQQJ0Ig1qKgIAIgyUIAMgDWoqAgAiFSAHIApqIg0qAgAiFpSTIheTOAIAIA0gByoCACALIBWUIAwgFpSSIguTOAIAIAQgFyAEKgIAkjgCACAHIAsgByoCAJI4AgAgBEEEaiEEIAdBBGohByAIQQFqIQggCUF/aiIJDQALIBMgEGohEyAUIBBqIRQgEiAOaiISIAVJDQALIAohDiAKIAVNDQALCyAGRQ0AIAWzIQsDQCAAIAAqAgAgC5U4AgAgASABKgIAIAuVOAIAIABBBGohACABQQRqIQEgBUF/aiIFDQALCwsANARuYW1lAAsKbm9pc2Uud2FzbQEMAQAJbm9pc2VfZmZ0BxIBAA9fX3N0YWNrX3BvaW50ZXIAfwlwcm9kdWNlcnMBDHByb2Nlc3NlZC1ieQEFY2xhbmdfMTcuMC4wIChodHRwczovL2dpdGh1Yi5jb20vc3dpZnRsYW5nL2xsdm0tcHJvamVjdC5naXQgMTA5OTliNmQwMzRmZTMxOGYzZDU2YzgzYmRkYjY1NzI1OTNhOGJiMCkASQ90YXJnZXRfZmVhdHVyZXMEKwptdWx0aXZhbHVlKw9tdXRhYmxlLWdsb2JhbHMrD3JlZmVyZW5jZS10eXBlcysIc2lnbi1leHQ=",};
// Worker programs live in workers/<name> (one real file each; byte-identical to the former embedded strings). A worker is started from a tiny Blob that sets the page's
// globals and importScripts() the shared file by absolute URL (Blob workers cannot resolve relative URLs). Bump the number after a name when that file changes.
const HMP_WORKER_VERSION={'render-worker.js':1,'mev-worker.js':1,'realtime-worker.js':1,'pcm-progress-worker.js':1,'large-midi-worker.js':1,'midi-load-worker.js':1,'mix-worker.js':1,'stft-worker.js':1,'reverse-worker.js':1,'sheet-worker.js':1,'singing-worker.js':1};
function hmpWorkerSource(name){const v=HMP_WORKER_VERSION[name];if(!v)throw Error('Unknown worker: '+name);return 'importScripts('+JSON.stringify(new URL('./workers/'+name+'?v='+v,location.href).href)+');';}
async function embeddedFetch(name,options={}){options.signal?.throwIfAborted();const data=embeddedAssets[name];if(!data)throw Error('Unknown embedded asset: '+name);const bytes=typeof Uint8Array.fromBase64==='function'?Uint8Array.fromBase64(data):(()=>{const s=atob(data),b=new Uint8Array(s.length);for(let i=0;i<s.length;i++)b[i]=s.charCodeAt(i);return b})();return new Response(bytes,{headers:{'Content-Type':'application/octet-stream'}})}
const MIDI_CACHE_STORAGE_KEY='hmp.midiFileCacheMiB';
function normalizeMidiCacheMiB(value){const n=Number(value);return Number.isInteger(n)&&n>=16&&n<=65536?n:1024;}
function getMidiCacheBytes(){return normalizeMidiCacheMiB(globalThis.__hmpMidiCacheBytes/1048576)*1048576;}
(function initMidiCacheSettings(){
 const select=document.getElementById('midi-file-cache'), custom=document.getElementById('midi-cache-custom'), row=document.getElementById('midi-cache-custom-row');
 let saved=1024;try{const v=localStorage.getItem(MIDI_CACHE_STORAGE_KEY);if(v!==null)saved=normalizeMidiCacheMiB(v);}catch{}
 const presets=new Set([500,1024,2048,4096,8192,16384]);
 select.value=presets.has(saved)?String(saved):'custom';custom.value=String(saved);row.hidden=select.value!=='custom';
 globalThis.__hmpMidiCacheBytes=saved*1048576;
 function apply(){row.hidden=select.value!=='custom';if(select.value==='custom'&&!custom.checkValidity())return;const n=normalizeMidiCacheMiB(select.value==='custom'?custom.value:select.value);globalThis.__hmpMidiCacheBytes=n*1048576;try{localStorage.setItem(MIDI_CACHE_STORAGE_KEY,String(n));}catch{}}
 select.addEventListener('change',apply);custom.addEventListener('change',apply);
})();
const hmpForcedCodecs=new WeakMap();
// G-code (gcode gco gc g nc ngc tap cnc mpf ncc cam eia min anc) is NOT listed here: it opens in the CAD toolpath viewer, which shows the text itself when a file has no moves to draw.
const HMP_CODE_EXT=new Set('py pyw pyi js mjs cjs jsx ts tsx mts cts java c h cc cpp cxx c++ hh hpp hxx ipp inl tpp ino cu cuh hip cl clh metal cs csx go rs php phtml kt kts swift rb rake gemspec r rscript sh bash zsh ksh fish csh tcsh dash ash command bashrc zshrc profile bash_profile bash_login bash_logout zprofile zshenv zlogin kshrc cshrc tcshrc asm s inc nasm masm a51 lst lss disasm nas a65 z80 sx dis objdump bat cmd btm ps1 psm1 psd1 ps1xml psc1 pssc vbs vbe vba bas frm vb wsc reg inf pl pm raku rakumod rakudoc rakutest p6 pm6 awk gawk sed tcl tk itcl jl lua luau groovy gradle gvy scala sc sbt dart ex exs eex heex erl hrl escript clj cljs cljc edn hs lhs hsc ml mli mll mly fs fsx fsi fsscript re rei res resi nim nims nimble zig cr d di adb ads ada gpr f f77 f90 f95 f03 f08 for ftn fpp cob cbl cobol cpy pas dpr pp lpr lisp lsp asd scm ss sld sps rkt rktl rktd scrbl el pro prolog plg mm sv svh vh svi vhd vhdl vho glsl vert frag geom tesc tese comp rgen rchit rmiss hlsl hlsli fx fxh cginc compute shader usf ush wgsl sol vy move cairo graphql gql graphqls proto thrift tf tfvars hcl nomad tfstack nix dockerfile containerfile mk make mak gmk ninja cmake meson vue svelte astro hbs handlebars mustache twig j2 jinja jinja2 njk liquid ejs erb css scss sass less styl stylus pcss pug jade haml slim yaml yml toml json json5 jsonc hjson geojson jsonl ndjson sql psql plsql pgsql mysql tsql ddl dml ahk ahk2 au3 aut applescript scpt osascript abap st gst gd tscn tres ink twee tw logo lg lean agda idr mojo odin gleam ha pony vala vapi wren janet io bf b brainfuck bfk ook ws mal mb befunge bf93 b98 bef i lol lols lolcode spl chef arnoldc rock unl gs apl dyalog aplf apln bqn ijs ijt k fth 4th forth'.split(' '));
// HMP format aliases: only interchangeable file types and plain-text names.
// Never rewrite the original on disk. Viewers get an internal File alias only when required.
const HMP_ALIAS_GROUPS=Object.freeze({
    txt:'text log logfile trace trc out err stdout stderr lst list nfo diz asc ascii utf8 utf16 readme info md markdown mdown mkd mkdn rst adoc asciidoc org textile pod json jsonl ndjson json5 jsonc geojson topojson xml xsd xsl xslt dtd plist xaml yaml yml toml ini cfg conf config cnf properties prop env rc reg inf service socket timer mount target rules manifest lock diff patch rej po pot strings ipynb har http rest sql ddl dml dump bib sty cls aux toc lof lot bbl blg css scss sass less bat cmd ps1 psd1 psm1 lua tcl v vhdl vhd sv svh f f90 f95 for pas pp dart groovy gradle scala clj cljs ex exs erl hrl hs lhs ml mli sml zig nim vbs vb fs fsx lisp lsp el scm rkt sol tf tfvars hcl dockerfile make cmake mk ninja gitignore gitattributes gitmodules editorconfig npmrc yarnrc bashrc zshrc profile vimrc tmuxconf htaccess robots tool run wsf wsh hta jse scpt',
    tex:'ltx latex',
    jpg:'jpeg jpe jfif jif jfi',
    tif:'tiff',
    wav:'wave',
    aif:'aiff',
    ogg:'oga',
    mpg:'mpeg mpe',
    mov:'qt',
    '3gp':'3gpp',
    '3g2':'3gpp2',
    mid:'midi',
    smi:'sami',
    html:'htm xhtml',
    step:'stp',
    iges:'igs',
    gcode:'gco gc g nc ngc tap cnc mpf ncc cam eia min anc ufp bgcode'
});
const HMP_ALIAS_MAP=new Map(Object.entries(HMP_ALIAS_GROUPS).flatMap(([canonical,aliases])=>aliases.split(' ').map(alias=>[alias,canonical])));
const HMP_TEXT_NAMES=new Set('readme license licence copying authors contributors notice changelog changes history news install version todo thanks makefile gnumakefile dockerfile containerfile gemfile rakefile procfile cmakelists kconfig sconstruct sconscript build workspace justfile vagrantfile .gitignore .gitattributes .gitmodules .editorconfig .npmrc .yarnrc .env .bashrc .zshrc .profile .vimrc .htaccess'.split(' '));
const HMP_NO_TEXT_FALLBACK=new Set('exe dll com msi sys scr ocx cpl apk ipa app deb rpm dmg iso img vhdx vmdk vdi zip rar 7z tar gz gzip tgz bz2 bzip2 xz txz zst zstd lz lzma lz4 cab ar jar war ear class pyc pyo o a lib so dylib wasm bin db sqlite sqlite3 mdb accdb pkl pickle npy npz pt pth safetensors onnx h5 hdf5 mat parquet feather arrow eps ps svgz j2k j2c jpc jpx jpf dib 3mf ifc fbx glb gltf dae skp sldprt sldasm ipt iam x_t x_b stpz igesz dgn cdr raw dng cr2 cr3 nef arw orf raf rw2 heic heif'.split(' '));
// Script files recognised by NAME (no useful extension) open in the code viewer with the matching language; matched on the lower-case file name.
const HMP_CODE_NAMES=new Map(Object.entries({makefile:'mk',gnumakefile:'mk','cmakelists.txt':'cmake','meson.build':'meson','build.ninja':'ninja',dockerfile:'dockerfile',containerfile:'dockerfile',jenkinsfile:'groovy',vagrantfile:'rb',gemfile:'rb',rakefile:'rb',podfile:'rb',brewfile:'rb','.bash_aliases':'sh','.bash_logout':'sh'}));
// First line '#!/bin/sh', '#!/usr/bin/env python3' ... : script type from the interpreter. Used for files with no/unknown extension (and .run/.tool).
const HMP_SHEBANG_EXT=new Set(['run','tool']);
const HMP_SHEBANG_MAP=new Map(Object.entries({sh:'sh',bash:'sh',dash:'sh',ash:'sh',ksh:'sh',zsh:'sh',busybox:'sh',fish:'sh',csh:'sh',tcsh:'sh',python:'py',python2:'py',python3:'py',pypy:'py',pypy3:'py',node:'js',nodejs:'js',deno:'js',bun:'js',tsx:'ts','ts-node':'ts',perl:'pl',ruby:'rb',php:'php',lua:'lua',luajit:'lua',awk:'awk',gawk:'awk',mawk:'awk',nawk:'awk',sed:'awk',tclsh:'tcl',wish:'tcl',expect:'tcl',rscript:'r',pwsh:'ps1',powershell:'ps1',julia:'jl',groovy:'groovy',scala:'scala',swift:'swift',elixir:'ex',escript:'erl',osascript:'applescript',make:'mk',raku:'raku',crystal:'cr',nim:'nim',racket:'rkt',guile:'scm',sbcl:'lisp',runhaskell:'hs',runghc:'hs',ocaml:'ml',dart:'dart',kotlin:'kts'}));
function hmpShebangExt(b){
    if(!b||b.length<4||b[0]!==0x23||b[1]!==0x21)return '';
    let end=b.indexOf(10);if(end<0)end=Math.min(b.length,200);
    const line=String.fromCharCode(...b.subarray(2,Math.min(end,200))).trim();
    const parts=line.split(/\s+/).filter(Boolean);if(!parts.length)return '';
    let prog=parts[0].split('/').pop().toLowerCase();
    if(prog==='env'){const rest=parts.slice(1).filter(x=>!/^-/.test(x)&&!x.includes('='));prog=(rest[0]||'').split('/').pop().toLowerCase();}
    return HMP_SHEBANG_MAP.get(prog)||HMP_SHEBANG_MAP.get(prog.replace(/[0-9.]+$/,''))||'';
}
const hmpKnownText=new WeakSet(),hmpAliasViews=new WeakMap();
const hmpRawExt=f=>/\.([^.\\/]+)$/.exec(f.name||'')?.[1].toLowerCase()||'';
function hmpCanonicalExt(f){
    const n=(f.name||'').toLowerCase(),e=hmpRawExt(f);
    if(HMP_CODE_EXT.has(e))return e; // Existing 16-language code viewer always wins.
    if(/\.(?:gcode|gco|gc|g|nc|ngc|tap|cnc|mpf|ncc|cam|eia|min|anc)\.gz$/.test(n))return 'gcode'; // compressed G-code (.gcode.gz)
    const codeName=HMP_CODE_NAMES.get(n)||(/^dockerfile\.[a-z0-9_.-]+$/.test(n)?'dockerfile':'');
    if(codeName)return codeName;
    if(hmpKnownText.has(f)||HMP_TEXT_NAMES.has(n)||/^(?:\.env|\.env\.[a-z0-9_\-]+)$/.test(n)||/\.log\.\d+(?:-\d{2}-\d{2})?$/.test(n))return 'txt';
    if(/\.fb2\.zip$/.test(n))return 'fbz'; // zipped FictionBook
    if(e==='diff'||e==='patch'||e==='rej')return 'diff'; // changes viewer (visual-viewers/diff/); 'View as plain text' stays inside it
    return HMP_ALIAS_MAP.get(e)||e;
}
function hmpAliasFile(file,ext){
    if(hmpRawExt(file)===ext)return file;
    let byExt=hmpAliasViews.get(file);if(!byExt){byExt=new Map();hmpAliasViews.set(file,byExt);}
    if(!byExt.has(ext)){
        const stem=file.name.replace(/\.[^.\\/]+$/,'')||file.name;
        byExt.set(ext,new File([file],stem+'.'+ext,{type:file.type,lastModified:file.lastModified}));
    }
    return byExt.get(ext);
}
const hmpTextLike=f=>hmpCanonicalExt(f)==='txt'||/\.(x?html?|csv|tsv|rtf|tex|ltx|latex|dvi|diff|patch|rej)$/i.test(f.name);
// Bounded sniff: unknown text is opt-in through explicit Open/drop, after existing magic recognition.
function hmpLooksText(b,{legacy=false,empty=false,partial=false}={}){
    if(!b.length)return empty;
    let encs=['utf-8'];const bom=b[0]===255&&b[1]===254?'utf-16le':b[0]===254&&b[1]===255?'utf-16be':null;
    if(bom)encs=[bom];
    else if(b.includes(0)){
        let even=0,odd=0;for(let i=0;i<b.length;i++)if(b[i]===0)i%2?odd++:even++;
        if(b.length>=4&&odd>b.length*.18&&even<b.length*.05)encs=['utf-16le'];
        else if(b.length>=4&&even>b.length*.18&&odd<b.length*.05)encs=['utf-16be'];
        else return false;
    }else if(legacy)encs.push('euc-kr','windows-1252');
    for(const enc of encs){
        try{
            // stream:true only if sample is a prefix; avoid rejecting a truncated multibyte codepoint.
            const s=new TextDecoder(enc,{fatal:true}).decode(b,{stream:partial});
            if(!/[\x00-\x08\x0b\x0e-\x1a\x1c-\x1f\x7f-\x9f\ufffd]/.test(s))return true;
        }catch{}
    }
    return false;
}
const hmpCodeAmbiguous=e=>e==='ts'||e==='mts';
globalThis.hmpVisualViewers ??= new Map();
// Dev2 bounded document page paths. Register after the outer viewer completes.
const hmpDev2PageMounts = new Map([
    ['txt', async (file, container, opts) => (await import('./visual-viewers/office-region/mount-text-region.mjs?v=cf8711b3')).mountTextRegion(file, container, opts)],
    // LaTeX opens as the built (typeset) document; the source stays one click away. DVI gets a friendly note.
    ['tex', async (file, container, opts) => (await import('./visual-viewers/tex/tex-build.mjs?v=91d64414')).mountTexFile(file, container, opts)],
    ['dvi', async (file, container, opts) => (await import('./visual-viewers/tex/dvi-view.mjs?v=450eb313')).mountDvi(file, container, opts)],
    ['rtf', async (file, container, opts) => (await import('./visual-viewers/rtf/mount-rtf.mjs?v=7d9b7d96')).mountRtf(file, container, opts)],
    ['html', async (file, container, opts) => (await import('./visual-viewers/html-iframe.mjs?v=47ac8d18')).mountHtmlFrame(file, container, opts)],
    // CSV/TSV are text tables; bypass whole-office WASM and use bounded row/column reads.
    ['csv', async (file, container, opts) => (await import('./visual-viewers/sheet-view.mjs?v=956dc741')).mountSheetFile(file, container, opts)],
    ['tsv', async (file, container, opts) => (await import('./visual-viewers/sheet-view.mjs?v=956dc741')).mountSheetFile(file, container, opts)],
    ['hwpx', async (file, container, opts) => (await import('./visual-viewers/office-region/mount-hwpx-window-dev2.mjs?v=e3ad6047')).mountHwpxWindow(file, container, opts)],
    ['pptx', async (file, container, opts) => (await import('./visual-viewers/office-region/mount-continuous-office-dev2.mjs?v=618266f9')).mountContinuousOfficeDev2(file, container, {...opts, kind: 'pptx'})]
]);
// OpenDocument drawings (HMP drawing renderer): odg, otg and flat fodg, streamed page by page.
for(const extension of ['odg','otg','fodg'])hmpDev2PageMounts.set(extension,async(file,container,opts)=>(await import('./visual-viewers/odg/mount-odg.mjs?v=2de6e354')).mountOdg(file,container,opts));
// E-books and comics (visual-viewers/ebook/): EPUB, MOBI/AZW/AZW3/KF8, FB2 (.fb2, .fb2.zip, .fbz), CBZ/CBR/CB7/CBT. Palm .pdb/.prc books are recognised by content (hmpSniff).
for(const extension of 'epub mobi azw azw3 kf8 fb2 fbz cbz cbr cb7 cbt htmlz djvu djv'.split(' '))hmpDev2PageMounts.set(extension,async(file,container,opts)=>(await import('./visual-viewers/ebook/mount.mjs?v=9555b802')).mountEbook(file,container,opts));
// RAR and 7-Zip archives: a list of the files inside with a preview (password-protected ones are unlocked first by the password gate).
for(const extension of ['rar','7z'])hmpDev2PageMounts.set(extension,async(file,container,opts)=>(await import('./visual-viewers/archive/viewer.mjs?v=0d7c2ef8')).mountArchive(file,container,opts));
// Music scores: .hmpscore opens in the docked score editor; the other score types are routed to the optional converter (visual-viewers/vendor/score-convert/).
for(const extension of 'hmpscore nwc nwctxt mxl musicxml mscx mscz gp gp3 gp4 gp5 gpx mus musx'.split(' '))hmpDev2PageMounts.set(extension,async(file,container,opts)=>(await import('./visual-viewers/score/mount-score.mjs?v=73903f48')).mountScore(file,container,opts));
for(const extension of HMP_CODE_EXT)hmpDev2PageMounts.set(extension,async(file,container,opts)=>(await import('./visual-viewers/code/viewer.mjs?v=d81ec623')).mountCodeFile(file,container,opts));
// Diffs and patches (unified, git, format-patch, context, normal, combined) open as a paper-like list of changes; plain .txt/.log files that look like a diff get a small 'View as changes?' bar.
hmpDev2PageMounts.set('diff',async(file,container,opts)=>(await import('./visual-viewers/diff/diff-view.mjs?v=130bb58d')).mountDiff(file,container,opts));
{const t0=hmpDev2PageMounts.get('txt');if(t0)hmpDev2PageMounts.set('txt',async(file,container,opts)=>(await import('./visual-viewers/diff/diff-hint.mjs?v=ea964d2d')).mountTextWithHint(t0,file,container,opts));}
{const dIn=document.getElementById('midi');if(dIn)for(const x of ['.diff','.patch','.rej'])if(!dIn.accept.toLowerCase().includes(x))dIn.accept+=','+x;}
// Executable viewer (PE, ELF, Mach-O, ar archives, object files, firmware images, Java .class files). Programs are only displayed, never run.
const HMP_EXE_EXT=new Set('exe dll sys ocx scr efi cpl drv mui so elf o ko axf dylib bundle macho obj a lib ar hex ihx srec s19 s28 s37 mot bin rom fw class pyc pyo wasm'.split(' '));
// Executable mount. .obj is shared by the CAD viewer (Wavefront text) and COFF/OMF object files: routed by content below.
const hmpExeMount=async(file,container,opts)=>(await import('./visual-viewers/exe/exe-view.mjs?v=022ce3f1')).mountExeFile(file,container,opts);
const hmpCadObjMount=globalThis.hmpVisualViewers.get('obj'); // CAD mount registered by cad-viewer-dev2.js before this script runs
// Binary signatures (ELF, OMF THEADR/LIBHDR, COFF machine words, Mach-O, ar) are checked before any text test: they always go to the executable viewer.
const hmpBinarySig=h=>(h[0]===0x7F&&h[1]===0x45&&h[2]===0x4C&&h[3]===0x46)||h[0]===0x80||h[0]===0x82||[0x8664,0x014C,0xAA64,0x01C4,0x01C0].includes(h[0]|h[1]<<8)||
  (h[0]===0xFE&&h[1]===0xED&&h[2]===0xFA)||((h[0]===0xCE||h[0]===0xCF)&&h[1]===0xFA&&h[2]===0xED)||(h[0]===0xCA&&h[1]===0xFE&&h[2]===0xBA)||(h[0]===0x21&&h[1]===0x3C&&h[2]===0x61&&h[3]===0x72);
// Wavefront OBJ is text: the first 64 KB must decode as UTF-8 with no control bytes, and most non-blank lines must be OBJ statements.
async function hmpObjIsWavefront(file){
    const head=new Uint8Array(await file.slice(0,65536).arrayBuffer());
    if(!head.length||hmpBinarySig(head))return false;
    let end=head.length;
    if(file.size>head.length){const nl=head.lastIndexOf(10);end=nl<0?0:nl+1;} // drop a cut-off last line
    let text;try{text=new TextDecoder('utf-8',{fatal:true}).decode(head.subarray(0,end));}catch{return false;}
    if(/[\x00-\x08\x0E-\x1F\x7F]/.test(text))return false;
    const lines=text.replace(/^\uFEFF/,'').split(/\r?\n/).map(l=>l.trim()).filter(Boolean);
    const statement=/^(#|v\s|vn\s|vt\s|vp\s|f\s|l\s|p\s|o\s|g\s|s\s|mtllib\s|usemtl\s)/;
    const hits=lines.filter(l=>statement.test(l)).length;
    return hits>0&&hits*2>=lines.length;
}
for(const extension of HMP_EXE_EXT)if(extension!=='obj')hmpDev2PageMounts.set(extension,hmpExeMount);
hmpDev2PageMounts.set('obj',async(file,container,opts)=>((hmpCadObjMount&&await hmpObjIsWavefront(file))?hmpCadObjMount(file,container,opts):hmpExeMount(file,container,opts)));
{const exeInput=document.getElementById('midi');if(exeInput){const acc=new Set(exeInput.accept.split(',').filter(Boolean));for(const extension of HMP_EXE_EXT)acc.add('.'+extension);exeInput.accept=[...acc].join(',');}}
for(const extension of ['lnk','desktop','directory','url','website','webloc','fileloc','library-ms','searchconnector-ms'])hmpDev2PageMounts.set(extension,async(file,container,opts)=>(await import('./visual-viewers/shortcut/shortcut-viewer.mjs?v=2605656d')).mountShortcut(file,container,opts));
{const shortcutInput=document.getElementById('midi');if(shortcutInput)for(const extension of ['lnk','desktop','directory','url','website','webloc','fileloc','library-ms','searchconnector-ms'])if(!shortcutInput.accept.toLowerCase().includes('.'+extension))shortcutInput.accept+=',.'+extension;}
for (const [extension, mount] of hmpDev2PageMounts) globalThis.hmpVisualViewers.set(extension, mount);
globalThis.hmpViewersReady?.then(() => { for (const [extension, mount] of hmpDev2PageMounts) globalThis.hmpVisualViewers.set(extension, mount); });
// Markdown (.md etc.) is rendered like a Markdown reader; it still counts as plain text for routing (View source switches back).
const HMP_MD_EXT = new Set('md markdown mdown mkd mkdn'.split(' '));
const hmpMdMount = async (file, container, opts) => (await import('./visual-viewers/md-reader.mjs?v=ce9e772b')).mountMdReader(file, container, opts);
const HMP_PW_EXT = new Set('docx docm dotx dotm xlsx xlsm xltx xltm pptx pptm ppsx ppsm potx potm doc dot xls xlt odt ott ods ots odp otp cbz zip ppt pps pot hwp hwpx rar 7z cbr cb7'.split(' '));
function hmpVisualMountFor(file) {
    if (HMP_MD_EXT.has(hmpRawExt(file)) && !hmpKnownText.has(file)) return hmpMdMount;
    const extension = hmpCanonicalExt(file);
    if(HMP_CODE_EXT.has(extension)&&hmpCodeAmbiguous(extension)&&(hmpForcedCodecs.get(file)==='video'||(!hmpForcedCodecs.has(file)&&/^video\//i.test(file.type||''))))return null;
    const mount = globalThis.hmpVisualViewers.get(extension);
    // Password-protected documents: ask for the password, decrypt in memory, open the plain copy (visual-viewers/password/gate.mjs).
    const hmpPwWrap=m=>{const raw=hmpRawExt(file);return (HMP_PW_EXT.has(extension)||HMP_PW_EXT.has(raw))?(f,c,o)=>import('./visual-viewers/password/gate.mjs?v=c6ba4770').then(g=>g.openWithPassword(m,f,c,o,HMP_PW_EXT.has(raw)?raw:extension)):m;};
    return typeof mount === 'function' ? hmpPwWrap(hmpRawExt(file)===extension?mount:(f,c,o)=>mount(hmpAliasFile(f,extension),c,o)) : null;
}
// Documents whose extension is also an everyday text file are opened only when chosen explicitly (Open / drop), never picked up by folder scans.
const hmpFolderViewer=f=>hmpVisualMountFor(f)&&!hmpTextLike(f);
let hmpSubtitleOffset=0;
// Subtitle files keep their FileSystemFileHandle (Chromium File System Access API) so a timing fix can be written back
// into the original file. Firefox/Safari have no user-file handles: they keep the plain file inputs and download fallback.
const hmpSubHandles=new WeakMap();
const hmpSubExt=/\.(lrc|smi|sami|srt|vtt|ass|ssa)$/i;
// Open dialog: one filter per kind of media (the system dialog also keeps its own "All files" choice).
const HMP_OPEN_TYPES=(()=>{const g=(d,x)=>{const canonical=x.split(' '),ext=new Set(canonical);for(const [alias,target] of HMP_ALIAS_MAP)if(target!=='txt'&&canonical.includes(target))ext.add(alias);return {description:d,accept:{'application/octet-stream':[...ext].map(e=>'.'+e)}}};return [
g('Plain text and configuration','txt '+HMP_ALIAS_GROUPS.txt),
g('MIDI and lyrics','mid midi kar rmi lrc'),
g('Audio and lyrics','mp3 wav wave ogg oga opus flac m4a aac aif aiff webm mp4 wma ape wv tta tak alac amr awb ac3 eac3 dts mka au snd caf mp2 mpa ra spx voc adts aifc m4b m4p a64 dsf dff oma at3 rf64 bw64 w64 rifx mpc mp1 xm s3m it 669 mtm stm umx gsm dss shn ofr sln sph mptm okt far ult amf ams dbm dmf dsm mdl med mt2 psm ptm j2b mo3 vgm vgz nsf nsfe spc gbs hes kss ay sap gym thd mlp dtshd ec3 sbc dfpwm adx brstm bfstm hca genh xwma lrc'),
g('Video and subtitles','mp4 m4v webm ogv mov mkv avi mpeg mpg wmv 3gp 3g2 flv f4v ts mts m2ts vob asf rm rmvb mxf divx nut ogm m1v m2v mpe mj2 swf bik smk ivf y4m h264 264 h265 265 hevc avs trp tp m2t mod mp4v m4s wtv dv dif gxf smi sami srt vtt ass ssa'),
g('Images and drawings','jpg jpeg png gif webp bmp tif tiff psd psb avif apng ico cur heic heif jxl jp2 svg ai'),
g('CAD and 3D models','stl dxf dwg obj off ply 3mf gcode nc ngc gco gc g tap cnc mpf ncc cam eia min anc ufp bgcode step stp iges igs brep fcstd'),
g('Source code',[...HMP_CODE_EXT].join(' ')),
g('Documents','pdf doc docx dot dotx odt ott rtf txt tex ltx latex dvi html fodt hwp hwpx xls xlsx xlsm xlt xltx ods ots fods csv tsv ppt pptx pptm pps ppsx odp otp fodp odg otg fodg'),
g('E-books and comics','epub mobi azw azw3 kf8 fb2 fbz cbz cbr cb7 cbt htmlz djvu djv'),
g('Music scores','hmpscore nwc nwctxt mxl musicxml mscx mscz gp gp3 gp4 gp5 gpx mus musx'),
g('KiCad and Gerber','kicad_sch sch kicad_pcb gbr ger gm1 gko gtl gbl gts gbs gto gbo g2 g3 drl xln hmpgerber'),
g('Programs, libraries and firmware',[...HMP_EXE_EXT].filter(e=>e!=='obj').join(' '))];})();
let hmpFsBroken=false;
function hmpCanPick(){return !hmpFsBroken&&typeof globalThis.showOpenFilePicker==='function';}
function hmpFsNote(m){for(const id of ['error','file-status']){const el=document.getElementById(id);if(el)el.textContent=m;}}
function hmpHandleDB(){return new Promise((res,rej)=>{const r=indexedDB.open('hmp-subtitle-handles',1);r.onupgradeneeded=()=>r.result.createObjectStore('h');r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error);});}
// Recent subtitle handles survive reloads (write permission is asked again when used).
async function hmpRememberHandle(file,handle){try{const db=await hmpHandleDB();const tx=db.transaction('h','readwrite'),st=tx.objectStore('h');st.put({handle,size:file.size,lastModified:file.lastModified,t:Date.now()},file.name);const ks=st.getAllKeys(),vs=st.getAll();vs.onsuccess=()=>{const old=ks.result.map((k,i)=>[k,vs.result[i].t]).sort((a,b)=>b[1]-a[1]).slice(50);for(const [k] of old)st.delete(k);};await new Promise(r=>{tx.oncomplete=tx.onerror=tx.onabort=r;});db.close();}catch{}}
async function hmpStoredHandle(file){try{const db=await hmpHandleDB();const rec=await new Promise((res,rej)=>{const r=db.transaction('h').objectStore('h').get(file.name);r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error);});db.close();if(rec?.handle&&rec.size===file.size&&rec.lastModified===file.lastModified)return rec.handle;}catch{}return null;}
function hmpTagHandle(file,handle){if(file&&handle?.kind==='file'&&hmpSubExt.test(file.name)&&hmpSubExt.test(handle.name||'')){hmpSubHandles.set(file,handle);hmpRememberHandle(file,handle);}return file;}
// Ask for write access to a subtitle right after it is opened (while the click still counts); Apply asks again if this was refused.
async function hmpAskWrite(h){try{const o={mode:'readwrite'};if(typeof h?.queryPermission==='function'&&await h.queryPermission(o)==='granted')return;if(typeof h?.requestPermission==='function')await h.requestPermission(o);}catch{}}
// Opens the system picker; null when the user cancelled. Any other failure turns the picker off and the plain file input is used next time.
const hmpBlockedOpenExt=new Set(); // .exe used to be refused; the executable viewer only displays programs, it never runs them
const hmpIsBlockedOpenFile=f=>hmpBlockedOpenExt.has((/\.([^.\\/]+)$/.exec(f?.name||'')?.[1]||'').toLowerCase());
async function hmpPickFiles(opts){try{const hs=await globalThis.showOpenFilePicker(opts);await Promise.all(hs.filter(h=>hmpSubExt.test(h.name||'')).map(hmpAskWrite));const files=await Promise.all(hs.map(async h=>hmpTagHandle(await h.getFile(),h)));return files.filter(f=>!hmpIsBlockedOpenFile(f));}catch(e){if(e?.name!=='AbortError'){hmpFsBroken=true;console.warn('File picker unavailable, using the standard file dialog:',e);hmpFsNote('Please click Open again to choose the file.');}return null;}}
// Must run synchronously inside the drop event; returns promises of handles.
function hmpDropHandles(dt){const out=[];try{if(typeof DataTransferItem!=='undefined'&&typeof DataTransferItem.prototype.getAsFileSystemHandle==='function')for(const it of dt?.items||[])if(it.kind==='file')out.push(Promise.resolve(it.getAsFileSystemHandle()).catch(()=>null));}catch{}return out;}
async function hmpTagDropped(promises,list){if(!promises.length)return;const hs=(await Promise.all(promises)).filter(h=>h?.kind==='file');await Promise.all(hs.filter(h=>hmpSubExt.test(h.name||'')).map(hmpAskWrite));for(const f of list)if(hmpSubExt.test(f.name)&&!hmpSubHandles.has(f)){const h=hs.find(h=>h.name===f.name);if(h)hmpTagHandle(f,h);}}
// Synthesis parallelism: one worker per logical CPU core (channels are the split unit).
function hmpSynthThreads(){return Math.max(1,Math.floor(globalThis.navigator?.hardwareConcurrency||2));}
// PCM buffers may use up to half of reported device memory (browsers report at most 8 GB), min 512 MiB.
// Shared shell helpers: one size label style (KiB / MiB / GiB / TiB) and one way to hand a Blob to the browser as a download.
function hmpFormatSize(bytes){let v=Math.max(0,Number(bytes)||0)/1024,i=0;const u=['KiB','MiB','GiB','TiB'];while(v>=1024&&i<u.length-1){v/=1024;i++;}return v.toFixed(1)+' '+u[i];}
function hmpDownloadBlob(blob,name){const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name;document.body.append(a);try{a.click();}finally{a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);}}
function hmpSynthMemoryBudget(){const gb=globalThis.navigator?.deviceMemory||4;return Math.max(512*1048576,gb*1073741824/2);}
globalThis.__hmpScoreFontURL=new URL('assets/fonts/Bravura.woff2',document.baseURI).href;
// The playback sheet has no size limit. Small pieces are engraved whole (repeat folding, PDF export, exact note counter); a long or large MIDI is engraved in windows
// (SheetView.prepareWindowed): only the chunks around the playhead exist, so memory does not grow with the piece.
const HMP_SHEET_WINDOW_BYTES = 8 * 1048576, HMP_SHEET_WINDOW_SECONDS = 2 * 3600;
function hmpSheetWindowed(song) { return !!song && (song.approximate === true || song.duration > HMP_SHEET_WINDOW_SECONDS || song.file?.size > HMP_SHEET_WINDOW_BYTES); }
function makeWorker(name){const font=name==='sheet-worker.js'?'globalThis.__hmpScoreFontURL='+JSON.stringify(globalThis.__hmpScoreFontURL)+';\n':'';const url=URL.createObjectURL(new Blob(['globalThis.__hmpMidiCacheBytes='+getMidiCacheBytes()+';\n',font,hmpWorkerSource(name)],{type:'text/javascript'}));try{return new Worker(url)}finally{setTimeout(()=>URL.revokeObjectURL(url),1000)}}
// The picker must never silently succeed while the application failed to load.
(()=>{
 const $=id=>document.getElementById(id);
 const status=message=>{ $('error').textContent=message; $('file-status').textContent=message; };
 let failed=null, pending=Promise.resolve();
 const ready=Promise.resolve().then(()=>(()=>{const hmpPrepared=new WeakMap();
const hmpWarmPCM=new Map();const hmpObjectIds=new WeakMap();let hmpObjectSeq=0;function hmpObjectId(o){if(!hmpObjectIds.has(o))hmpObjectIds.set(o,++hmpObjectSeq);return hmpObjectIds.get(o);}function hmpMemoryPCMKey(file,font,config){return JSON.stringify([hmpObjectId(file),hmpObjectId(font),config]);}let hmpWarmBytes=0;const HMP_WARM_LIMIT=512*1024*1024;
const HMP_DATA_VERSION='hmp-prep-3';const HMP_SCORE_PERSIST_LIMIT=16*1024*1024;const hmpFileKeys=new WeakMap();const hmpSmall=new Map();let hmpDbPromise=null;let hmpKeepHook=null;
// Key = data version + name + size + lastModified + SHA-256 of the first and last 64 KiB (1 MiB each cost ~25 ms of main thread).
function hmpFileKey(file){let p=hmpFileKeys.get(file);if(!p){p=(async()=>{const M=65536,parts=[file.slice(0,M)];if(file.size>M)parts.push(file.slice(Math.max(M,file.size-M)));let h='';try{h=[...new Uint8Array(await crypto.subtle.digest('SHA-256',await new Blob(parts).arrayBuffer()))].slice(0,12).map(b=>b.toString(16).padStart(2,'0')).join('');}catch{}return JSON.stringify([HMP_DATA_VERSION,file.name,file.size,file.lastModified,h]);})();hmpFileKeys.set(file,p);}return p;}
function hmpDb(){return hmpDbPromise||=new Promise(resolve=>{try{const q=indexedDB.open('hmp-prepared',1);q.onupgradeneeded=()=>q.result.createObjectStore('items');q.onerror=q.onblocked=()=>resolve(null);q.onsuccess=()=>{const db=q.result;resolve(db);try{const s=db.transaction('items','readwrite').objectStore('items'),k=s.getAllKeys();k.onsuccess=()=>{for(const key of k.result)if(!String(key).startsWith('["'+HMP_DATA_VERSION+'"'))s.delete(key);};}catch{}};}catch{resolve(null);}});}
function hmpDbGet(key){return hmpDb().then(db=>db&&new Promise(resolve=>{try{const q=db.transaction('items').objectStore('items').get(key);q.onsuccess=()=>resolve(q.result||null);q.onerror=()=>resolve(null);}catch{resolve(null);}}));}
function hmpDbPut(key,value){return hmpDb().then(db=>{if(db)try{db.transaction('items','readwrite').objectStore('items').put(value,key);}catch(e){console.warn('HMP prepared-data store',e);}});}
// Small results (tags/cover, audio analysis, MIDI scan): kept for the whole session, never evicted.
async function hmpSmallGet(file){const key=await hmpFileKey(file);let v=hmpSmall.get(key);if(v)return v;const stored=await hmpDbGet(key);v=hmpSmall.get(key);if(!v){v=stored||{};hmpSmall.set(key,v);}return v;}
async function hmpSmallPut(file,patch){try{const key=await hmpFileKey(file),v=await hmpSmallGet(file);Object.assign(v,patch);await hmpDbPut(key,v);}catch(e){console.warn('HMP prepared-data store',e);}}
// Score pages can be megabytes: persisted separately and only read back on demand.
function hmpScoreBytes(result){return (result?.pages||[]).reduce((n,p)=>n+(p.image?.size||0)+(p.layers||[]).reduce((m,l)=>m+(l.image?.size||0)+64,0)+4096,0);}
const HMP_SCORE_RENDER_VERSION=20;
function hmpScoreMatches(score,threshold,groups,clefMode){return score?.threshold===threshold&&(score.result?.clefMode||'split')===(clefMode||'split')&&Array.isArray(score.result?.sourceLayout?.staffBands)&&score.result?.defs?.every(d=>d.group===(groups?.[d.ch]??(d.ch===9?10:1)));}
async function hmpScoreGet(file){try{const score=await hmpDbGet((await hmpFileKey(file))+'|score');return score?.renderVersion===HMP_SCORE_RENDER_VERSION?score:null;}catch{return null;}}
async function hmpScorePut(file,value){if(value?.result?.chordTrack)hmpSmallPut(file,{midiChords:{v:2,threshold:value.threshold,track:value.result.chordTrack}});try{if(hmpScoreBytes(value.result)<=HMP_SCORE_PERSIST_LIMIT)await hmpDbPut((await hmpFileKey(file))+'|score',{...value,renderVersion:HMP_SCORE_RENDER_VERSION});}catch(e){console.warn('HMP score store',e);}}
// Packed canonical MEV (needed by realtime/MIDI-out playback): persisted separately like score pages.
const HMP_MEV_PERSIST_LIMIT=64*1024*1024;function hmpPackedSize(p){let n=0;for(const t of p?.pages||[])for(const g of t||[])n+=g.byteLength||0;return n;}
async function hmpMevGet(file){try{const v=await hmpDbGet((await hmpFileKey(file))+'|mev');return v?.rate===22050&&v.ver===2?v:null;}catch{return null;}}
async function hmpMevPut(file,packed){try{if(packed&&hmpPackedSize(packed)<=HMP_MEV_PERSIST_LIMIT)await hmpDbPut((await hmpFileKey(file))+'|mev',packed);}catch(e){console.warn('HMP MEV store',e);}}
function hmpScoreRemember(file,threshold,result){hmpKeepHook?.(file,'score',{threshold,result},hmpScoreBytes(result));hmpScorePut(file,{threshold,result});}

function hmpPCMKeep(key,data){if(!key||!data||data.byteLength>HMP_WARM_LIMIT)return false;const old=hmpWarmPCM.get(key);if(old)hmpWarmBytes-=old.byteLength;hmpWarmPCM.delete(key);while(hmpWarmBytes+data.byteLength>HMP_WARM_LIMIT&&hmpWarmPCM.size){const k=hmpWarmPCM.keys().next().value;hmpWarmBytes-=hmpWarmPCM.get(k).byteLength;hmpWarmPCM.delete(k);}hmpWarmPCM.set(key,data);hmpWarmBytes+=data.byteLength;return true;}
async function hmpVerifiedRuntimeBytes(buf, expected, allowLf, label) {
    const hash = async bytes => Array.from(
        new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
        value => value.toString(16).padStart(2, '0')
    ).join('');
    if (await hash(buf) === expected) return buf;
    if (allowLf) {
        const input = new Uint8Array(buf);
        const output = new Uint8Array(input.length);
        let length = 0;
        for (let i = 0; i < input.length; i++) {
            if (input[i] === 13 && input[i + 1] === 10) continue;
            output[length++] = input[i];
        }
        if (length !== input.length) {
            const normalized = output.subarray(0, length);
            if (await hash(normalized) === expected) return normalized;
        }
    }
    throw Error(label + ' is corrupted or has the wrong version');
}
const modules={"./app.js":function(module,exports,require){
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.files = files;
const singing_js_1 = require("./singing.js");
const score_pdf_js_1 = require("./score-pdf.js");
const metadata_js_1 = require("./metadata.js");
const eq_editor_js_1 = require("./eq-editor.js");
const mev_cache_js_1 = require("./mev-cache.js");
const sheet_view_js_1 = require("./sheet-view.js");
const reverse_recording_js_1 = require("./reverse-recording.js");
const visual_timeline_js_1 = require("./visual-timeline.js");
const subtitles_js_1 = require("./subtitles.js");
const playlist_js_1 = require("./playlist.js");
const large_pcm_js_1 = require("./large-pcm.js");
const pcm_cache_js_1 = require("./pcm-cache.js");
const media_view_js_1 = require("./media-view.js");
const pcm_progress_js_1 = require("./pcm-progress.js");
const hmp_rules_js_1 = require("./hmp-rules.js");
const web_midi_js_1 = require("./web-midi.js");
const recent_js_1 = require("./recent.js");
const audio_render_js_1 = require("./audio-render.js");
const wav_export_js_1 = require("./wav-export.js");
const sf2_js_1 = require("./sf2.js");
const synth_js_1 = require("./synth.js");
const player_js_1 = require("./player.js");
const view_js_1 = require("./view.js");
const extras_js_1 = require("./extras.js");
const $ = id => document.getElementById(id);
let codecLoadAbort=null;
let ctx = new OfflineAudioContext(2, 1, 44100);
const synth = new synth_js_1.Synth(ctx), player = new player_js_1.Player(synth), view = createView();
player.signedSpeed=1;
const hmpReverse=()=>player.signedSpeed<0;
// MIDI's existing synthesis clock is elapsed reverse time; segmented media
// already exposes original source time. Convert only at the transport boundary.
const hmpDisplayTime=t=>player.song?.reverse&&!player.segmentedMedia?Math.max(0,player.song.duration-t):t;
const hmpTransportSeek=t=>{
 const song=player.song,D=song?.duration||0;
 if(!song||!Number.isFinite(t))return;
 t=Math.max(0,Math.min(D,t));const internal=song.reverse&&!player.segmentedMedia?D-t:t;
 if(!player.video&&!hmpVisualSession&&!recAudioMode.controls){
  hmpSeekRecord(song,hmpDisplayTime(player.time||0),t);
  spectrum.off=0;spectrum.zoomDirty=true;spectrum.dirty=true;
  ++spectrum.waveRefineToken;spectrum.waveRefineBusy=false;spectrum.waveSampleError=null;
  hmpClk.T=internal;hmpClk.p=null;hmpClk.on=false;
 }
 return player.seek(internal);
};
const hmpRestartTime=()=>hmpReverse()&&(player.segmentedMedia||player.video)?player.song.duration:0;
function hmpSyncAutomationButton(){const b=$('midi-automation-open');if(b){b.disabled=hmpReverse();b.title=hmpReverse()?'Automation requires nonnegative playback speed':'Animate the whole MIDI file';}}
let hmpSpeedChanging=false,hmpVideoPromoting=null;
async function hmpSetSignedSpeed(value){
 if(!Number.isFinite(value))throw Error('Invalid playback speed');
 const speed=value===0?0:Math.sign(value)*Math.max(.1,Math.min(5,Math.abs(value)));
 // A positive native rate change is synchronous and must never abort a media request.
 if(player.video&&!player.segmentedMedia&&(speed>=0||player.videoSilent)&&!hmpSpeedChanging){
  const previous=player.signedSpeed;
  try{await player.setSpeed(speed);}
  catch(e){$('speed').value=String(previous*100);throw e;}
  $('speed').value=String(speed*100);hmpSyncAutomationButton();return;
 }
 if(hmpSpeedChanging)return;
 const old=player.signedSpeed,oldMagnitude=player.speed,was=player.playing||player.starting,sourceTime=hmpDisplayTime(player.time),song=player.song,speedToken=mediaGeneration;
 if(speed===old){$('speed').value=String(speed*100);return;}
 if(speed<0&&original&&player.output){$('speed').value=String(old*100);throw Error('Reverse MIDI requires internal PCM output.');}
 hmpSpeedChanging=true;$('speed').disabled=true;
 try{
  player.pause();cancelBackground();invalidateAudioPrefetch();player.signedSpeed=speed;hmpSyncAutomationButton();
  if(player.segmentedMedia){await player.setSpeed(speed);}
  else if((player.audioBuffer||player.video)&&speed<0){
   const id=loadedEntry,item=playlist.items.find(x=>x.id===id);if(!item)throw Error('Reopen this media file to use reverse playback.');
   player.speed=Math.abs(speed);
   if(player.video){
    await hmpPromoteVideo(item.file,sourceTime,old,oldMagnitude);
   }else{
    // Audio-only transport may reopen; the visible video element must never do so.
    loadedEntry=null;await playEntry(id,false);
    if(!player.segmentedMedia)throw Error('Reverse playback requires the segmented media decoder.');
    await player.seek(sourceTime===0?player.song.duration:sourceTime);
   }
  }else if(original&&song){
   const reverse=speed<0;
   if(speed!==0)player.speed=Math.abs(speed);
   if(!!song.reverse!==reverse||player.speed!==oldMagnitude){player.invalidatePCM();if(reverse){player.realtimeMode=false;}if(original.streaming){original.reverse=reverse;player.song.reverse=reverse;}else{player.load(reverse?(0,extras_js_1.reverseSong)(original):original);player.song.reverse=reverse;}
    const t=reverse&&sourceTime===0&&old>=0?0:reverse?player.song.duration-sourceTime:sourceTime;
    player.pos=Math.max(0,Math.min(player.song.duration,t));visualTimeline.reset();hmpMidiSpectrumStop();}
  }else if(speed!==0)await player.setSpeed(speed);
  $('speed').value=String(speed*100);
  if(was&&speed!==0&&player.song)await player.play();
 }catch(e){if(speedToken!==mediaGeneration&&e?.name==='AbortError')return;player.pause();if(!player.segmentedMedia&&!player.song?.reverse){player.signedSpeed=old<0?1:old;player.speed=Math.abs(player.signedSpeed)||1;}else if(player.segmentedMedia){player.signedSpeed=player.segmentedMedia.engine.speed;player.speed=Math.abs(player.signedSpeed)||1;}$('speed').value=String(player.signedSpeed*100);throw e;}
 finally{hmpSpeedChanging=false;$('speed').disabled=false;hmpSyncAutomationButton();}
}

function createView() { try {
    return new view_js_1.View($('scene'));
}
catch (e) {
    $('error').textContent = '3D unavailable: ' + e.message;
    return { draw() { }, colors: Array.from({ length: 16 }, () => [.5, .5, .5]), stretch: [1, 2, 1], pitch: 0, yaw: 0, roll: 0, x: 0, y: 0, zoom: 1, upper: 1, lower: 1 };
} }
const spectrum = new media_view_js_1.Spectrogram($('spectrum')), sheet = new sheet_view_js_1.SheetView($('sheet-score'));
const defaultStaffGroups=()=>Array.from({length:16},(_,i)=>i===9?10:1);
const validStaffGroups=v=>Array.from({length:16},(_,i)=>Number.isInteger(+v?.[i])&&+v[i]>=1&&+v[i]<=16?+v[i]:i===9?10:1);
for(let i=0;i<16;i++){const label=document.createElement('label'),select=document.createElement('select');select.id='staff-group-'+i;select.setAttribute('aria-label','MIDI channel '+(i+1)+' group');for(let j=1;j<=16;j++)select.add(new Option(String(j),String(j)));label.append('CH '+(i+1),select);$('staff-group-grid').append(label);}
function writeScoreGroups(v){validStaffGroups(v).forEach((g,i)=>$('staff-group-'+i).value=g);}
function readNotationThreshold(){const n=Number($('notation-details-threshold').value);return Number.isFinite(n)?Math.max(50000,Math.floor(n)):50000;}
try{const saved=localStorage.getItem('hmp.notationThreshold');if(saved!==null)$('notation-details-threshold').value=saved;}catch{}
try{if(localStorage.getItem('hmp.sheetClefMode')==='single')$('sheet-clef-mode').value='single';}catch{}
$('notation-details-threshold').value=readNotationThreshold();
function readScoreOptions(){return {groups:validStaffGroups(defaultStaffGroups().map((_,i)=>$('staff-group-'+i).value)),chords:$('score-chords').checked,notationThreshold:readNotationThreshold(),clefMode:$('sheet-clef-mode').value==='single'?'single':'split'};}
writeScoreGroups(defaultStaffGroups());sheet.scoreOptions=readScoreOptions();
function applyScoreOptions(){const next=readScoreOptions();if(JSON.stringify(next)===JSON.stringify(sheet.scoreOptions))return;const thresholdChanged=next.notationThreshold!==sheet.scoreOptions?.notationThreshold;const groupsChanged=JSON.stringify(next.groups)!==JSON.stringify(sheet.scoreOptions?.groups)||next.clefMode!==sheet.scoreOptions?.clefMode;const clefChanged=next.clefMode!==sheet.scoreOptions?.clefMode;sheet.applyOptions(next);if(clefChanged)try{localStorage.setItem('hmp.sheetClefMode',next.clefMode);}catch{}if(thresholdChanged){$('notation-details-threshold').value=next.notationThreshold;try{localStorage.setItem('hmp.notationThreshold',String(next.notationThreshold));}catch{}}if(thresholdChanged||groupsChanged){const song=sheet.song, playing=player.playing||player.starting;sheet.close();if(song&&sheetModeSelected()){if(playing){player.pause();run(()=>player.play());}else prepareSheet(song).catch(error);}}}
$('notation-details-threshold').onchange=()=>{$('notation-details-threshold').value=readNotationThreshold();applyScoreOptions();};
$('staff-group-default').onclick=()=>{writeScoreGroups(defaultStaffGroups());applyScoreOptions();};$('staff-group-separate').onclick=()=>{writeScoreGroups(Array.from({length:16},(_,i)=>i+1));applyScoreOptions();};$('staff-group-apply').onclick=applyScoreOptions;$('score-chords').onchange=applyScoreOptions;$('sheet-clef-mode').onchange=applyScoreOptions;for(let i=0;i<16;i++)$('staff-group-'+i).onchange=applyScoreOptions;

$('graphic-mode').value = 'sheet';
function syncGraphicMode() { $('fall-controls').hidden = $('graphic-mode').value !== 'fall'; $('sheet-staff-groups').hidden = $('graphic-mode').value !== 'sheet'; }
syncGraphicMode();
const sheetModeSelected = () => $('graphic-mode').value === 'sheet';
const sheetReady = song => sheet.song === song && !!sheet.pages?.length;
$('graphic-mode').onchange = () => { if (document.body.hasAttribute('data-hmp-record-audio')) return; syncGraphicMode(); return run(async () => {
    const song = original;
    if ($('graphic-mode').value === 'spectrogram') { hmpMidiSpectrumEnsurePCM(); status('Spectrogram selected'); return; }
    if (!sheetModeSelected()) { status('3D Fall selected'); return; }
    if (!song?.streaming || sheetReady(song)) { status('Sheet selected'); return; }
    const playing = player.playing || player.starting;
    if (playing && !(sheet.song === song && sheet.part?.show)) {
        if (sheetStartDecision(song, player.time).ok) sheet.showPartial();
        else {
            player.pause();
            await player.play();
            return;
        }
    }
    await prepareSheet(song);
}); };
let rawSong;
let name = '', font = '', bgURL, original, lyrics = [], externalLyrics = null, loadedEntry = null, playlist = new playlist_js_1.Playlist(), selectedEntry = null, videoURL = null, videoLoadAbort = null, mediaGeneration = 0;
const status = message => { if (document.body.hasAttribute('data-hmp-record-audio')) return; $('error').textContent = message; $('file-status').textContent = message; };
const error = e => status(e?.hmpFriendly ? e.message : hmpFriendlyMessage(e));
const run = f => Promise.resolve().then(f).catch(error);
// Offline context is safe during initialization; create the live context only in a user gesture.
let liveAudio = false;
function ensureLiveAudioContext() {
    if (!liveAudio) {
        const gain = synth.master.gain.value;
        ctx = new AudioContext();
        synth.ctx = ctx;
        synth.master = ctx.createGain();
        synth.master.gain.value = gain;
        hmpMidiFxAttach(ctx, synth.master);
        synth.createEffects();
        synth.reset();
        liveAudio = true;
    }
}
function unlockAudio() {
    ensureLiveAudioContext();
    if (ctx.state !== 'running')
        return ctx.resume();
    return Promise.resolve();
}
function audioGesture(e) { if (e.isTrusted)
    unlockAudio().catch(error); }
document.addEventListener('click', audioGesture, true);
document.addEventListener('keydown', audioGesture, true);
// Match the selected output at startup; internal MEV needs no MIDI permission.
player.realtimeMode = $('midioutput').value === 'internal-mev';
player.realtimeRate = +$('rate').value;
let defaultFont;
async function loadDefaultFont() { if (!defaultFont) {
    const r = await hmpFetchAsset("assets/gm.sf2");
    if (!r.ok)
        throw Error('Default GM soundfont loading failed');
    defaultFont = new sf2_js_1.SoundFont(await r.arrayBuffer());
} return defaultFont; }
const initFont = loadDefaultFont().then(f => { if (!synth.font) {
    synth.font = f;
    font = 'gm.sf2 (Default GM)';
} }).catch(error);
const mev_client_js_1 = require("./mev-client.js");
async function prepareMev(song) { if (song.streaming)
    return; if (song.mevClient)
    return; const response = await embeddedFetch("wasm/core.wasm"); if (!response.ok)
    throw Error('WASM loading failed'); const wasm = await response.arrayBuffer(), client = new mev_client_js_1.MevClient(); try {
    await client.request('load', { events: song.events, wasm });
    if (player.song !== song) {
        client.close();
        return;
    }
    song.mevClient = client;
}
catch (e) {
    client.close();
    throw e;
} }
let activeConversion = null, loadClient = null, visualClient = null, visualPending = false;
const visualTimeline = new visual_timeline_js_1.VisualTimeline();

// Explicit transport seeks must not use the live-only visual stream. Queue destination
// and its +/-30 s neighbourhood first, then every intervening tile. Ranges are compact
// (one interval even for a multi-hour jump); decoded tiles spill to IndexedDB.
function hmpAddRange(list,a,b){
 if(!(b>a))return;let i=0;while(i<list.length&&list[i][1]<a)i++;
 while(i<list.length&&list[i][0]<=b){a=Math.min(a,list[i][0]);b=Math.max(b,list[i][1]);list.splice(i,1);}
 list.splice(i,0,[a,b]);
}
function hmpRangeMissing(list,a,b){
 for(const [x,y] of list){if(y<=a)continue;if(x>a)return a;a=Math.max(a,y);if(a>=b)return null;}
 return a<b?a:null;
}
let hmpSeekPlan=null,hmpSeekSerial=0,hmpSeekDB=null;
function hmpSeekDBOpen(){
 if(!hmpSeekDB)hmpSeekDB=new Promise((resolve,reject)=>{
  if(typeof indexedDB==='undefined'){reject(Error('IndexedDB unavailable'));return;}
  const r=indexedDB.open('hmp-visual-seek-v1',1);
  r.onupgradeneeded=()=>{const st=r.result.createObjectStore('tiles',{keyPath:['owner','id']});st.createIndex('owner','owner');st.createIndex('at','at');};
  r.onsuccess=()=>{const db=r.result;resolve(db);
   // Clean up abandoned sessions, without deleting another tab's active namespace.
   try{const tx=db.transaction('tiles','readwrite'),q=tx.objectStore('tiles').index('at').openCursor(IDBKeyRange.upperBound(Date.now()-86400000));q.onsuccess=()=>{const c=q.result;if(c){c.delete();c.continue();}};}catch{}
  };
  r.onerror=()=>reject(r.error);r.onblocked=()=>reject(Error('Visual cache blocked'));
 });
 return hmpSeekDB;
}
function hmpTileBytes(v){
 if(!v)return 0;if(ArrayBuffer.isView(v))return v.byteLength;if(v instanceof ArrayBuffer)return v.byteLength;
 if(Array.isArray(v))return 32+v.reduce((n,x)=>n+hmpTileBytes(x),0);
 if(typeof v==='object')return 64+Object.values(v).reduce((n,x)=>n+hmpTileBytes(x),0);return 8;
}
class HmpSeekTileStore{
 constructor(max=64*1048576){this.max=max;this.owner='hmp-'+Date.now()+'-'+Math.random().toString(36).slice(2);this.mem=new Map();this.bytes=0;this.saved=[];this.done=[];this.rev=0;this.closed=false;this.diskFailed=false;}
 peek(id){return this.mem.get(id)?.value;}
 touch(id){const e=this.mem.get(id);if(e){this.mem.delete(id);this.mem.set(id,e);return e.value;}}
 remember(id,value){
  const n=hmpTileBytes(value),old=this.mem.get(id);if(old){this.bytes-=old.n;this.mem.delete(id);}
  this.mem.set(id,{value,n});this.bytes+=n;this.rev++;
  while(this.bytes>this.max&&this.mem.size>1){let victim=null;for(const k of this.mem.keys()){if(k!==id&&!(this.pin&&k>=this.pin[0]&&k<this.pin[1])){victim=k;break;}}
   if(victim===null)break;this.bytes-=this.mem.get(victim).n;this.mem.delete(victim);}
 }
 async get(id){
  const m=this.touch(id);if(m!==undefined)return m;
  if(hmpRangeMissing(this.saved,id,id+1)!==null||this.closed)return undefined;
  try{const db=await hmpSeekDBOpen(),v=await new Promise((ok,no)=>{const q=db.transaction('tiles').objectStore('tiles').get([this.owner,id]);q.onsuccess=()=>ok(q.result?.value);q.onerror=()=>no(q.error);});
   if(v!==undefined&&!this.closed){this.remember(id,v);return v;}
  }catch{this.diskFailed=true;}
 }
 async put(id,value){
  if(this.closed)return;this.remember(id,value);hmpAddRange(this.done,id,id+1);
  if(this.diskFailed)return;
  try{const db=await hmpSeekDBOpen();if(this.closed)return;await new Promise((ok,no)=>{const tx=db.transaction('tiles','readwrite');tx.objectStore('tiles').put({owner:this.owner,id,at:Date.now(),value});tx.oncomplete=ok;tx.onerror=()=>no(tx.error);tx.onabort=()=>no(tx.error);});hmpAddRange(this.saved,id,id+1);}
  catch(e){this.diskFailed=true;console.warn('Seek tile disk cache unavailable; evicted tiles will be read again.',e);}
 }
 close(){if(this.closed)return;this.closed=true;this.mem.clear();this.bytes=0;
  if(hmpSeekDB)hmpSeekDB.then(db=>{const tx=db.transaction('tiles','readwrite'),q=tx.objectStore('tiles').index('owner').openCursor(IDBKeyRange.only(this.owner));q.onsuccess=()=>{const c=q.result;if(c){c.delete();c.continue();}};}).catch(()=>{});
 }
}
function hmpSeekRecord(song,oldT,newT){
 if(!song||!Number.isFinite(oldT)||!Number.isFinite(newT))return;
 const D=Number(song.duration)||0;if(!(D>0))return;
 oldT=Math.max(0,Math.min(D,oldT));newT=Math.max(0,Math.min(D,newT));
 if(!hmpSeekPlan||hmpSeekPlan.song!==song){hmpSeekDispose();hmpSeekPlan={song,ranges:[],target:newT,serial:0};}
 const p=hmpSeekPlan;p.target=newT;p.serial=++hmpSeekSerial;
 hmpAddRange(p.ranges,Math.min(oldT,newT),Math.max(oldT,newT));
 hmpAddRange(p.ranges,Math.max(0,newT-30),Math.min(D,newT+30));
}
function hmpSeekActive(){return hmpSeekPlan&&hmpSeekPlan.song===player.song?hmpSeekPlan:null;}
function hmpSeekDispose(){
 hmpSeekPlan=null;hmpSeekFall?.store.close();hmpSeekFall=null;
 if(hmpSeekSpec){hmpSeekSpec.store.close();hmpSeekSpec.close();hmpSeekSpec=null;}
}
// Convert source seconds into tile indices without materializing a huge list.
function hmpTileRange(a,b,step,total){return [Math.max(0,Math.min(total,Math.floor(a/step+1e-8))),Math.max(0,Math.min(total,Math.ceil(b/step-1e-8)))];}
function hmpSeekTileNext(store,visible,near,ranges,step,total,reverse=false,anchor=null){
 const find=(a,b,live)=>{if(reverse&&live){for(let i=b-1;i>=a;i--)if(store.peek(i)===undefined)return i;return null;}
  if(live){for(let i=a;i<b;i++)if(store.peek(i)===undefined)return i;return null;}
  return hmpRangeMissing(store.done,a,b);};
 if(anchor!==null&&anchor>=visible[0]&&anchor<visible[1]&&store.peek(anchor)===undefined)return anchor;
 const v=find(...visible,true);if(v!==null)return v;
 // Don't evict a visible working set just to prefill when no persistent cache is available.
 if(store.diskFailed&&store.bytes>=store.max*.75)return null;
 const n=find(...near,false);if(n!==null)return n;
 for(const [a,b] of ranges){const r=find(...hmpTileRange(a,b,step,total),false);if(r!==null)return r;}
 return null;
}
let hmpSeekFall=null,hmpSeekSpec=null;
function hmpFallSeekPump(song,t,speed){
 const plan=hmpSeekActive();if(!plan||!visualClient||!song?.streaming)return null;
 const key=String(view.mirror)+':'+!!song.reverse,c=visualClient;
 if(!hmpSeekFall||hmpSeekFall.song!==song||hmpSeekFall.key!==key||hmpSeekFall.client!==c){
  hmpSeekFall?.store.close();hmpSeekFall={song,key,client:c,store:new HmpSeekTileStore(),busy:null,signature:'',retryAt:0};
  visualTimeline.reset();visualTimeline.key=key;visualTimeline.reverse=!!song.reverse;
 }
 const f=hmpSeekFall,st=f.store,D=song.duration,step=5,total=Math.ceil(D/step);
 // Fall worker coordinates are the internal (elapsed) clock, also in reverse.
 const orient=(a,b)=>song.reverse?[D-b,D-a]:[a,b];
 const [na,nb]=orient(Math.max(0,plan.target-30),Math.min(D,plan.target+30));
 const ranges=plan.ranges.map(x=>orient(...x));
 const visible=hmpTileRange(Math.max(0,t),Math.min(D,Math.max(t+view.span,visualTimeline.target(t,speed,D))),step,total);
 const near=hmpTileRange(na,nb,step,total);st.pin=visible;
 f.loading=false;for(let i=visible[0];i<visible[1];i++)if(st.peek(i)===undefined){f.loading=true;break;}
 const sig=visible.join(':')+':'+st.rev;
 if(sig!==f.signature){
  f.signature=sig;const chunks=[];for(let i=visible[0];i<visible[1];i++){const w=st.touch(i);if(w)chunks.push({...w,clipEnd:Math.min(w.end,D,(i+1)*step)});}
  visualTimeline.chunks=chunks;visualTimeline.key=key;visualTimeline.reverse=!!song.reverse;
  // start/end describe the contiguous coverage containing the current time, not holes.
  let a=Infinity,b=-Infinity;for(const w of chunks){if(b>=w.start-.011){b=Math.max(b,w.clipEnd);}else if(w.start<=t+.011){a=w.start;b=w.clipEnd;}else break;}
  visualTimeline.start=a;visualTimeline.end=b;song.visualTimeline=visualTimeline;
 }
 if(f.busy||visualPending||performance.now()<f.retryAt)return f.busy||visualTask;
 const id=hmpSeekTileNext(st,visible,near,ranges,step,total,false,Math.min(total-1,Math.floor(t/step)));if(id===null)return null;
 f.busy=(async()=>{try{
  let w=await st.get(id);if(w!==undefined)return;
  if(hmpSeekFall!==f||st.closed)return;
  const a=id*step,b=Math.min(D,a+step),firstFrame=Math.round(a*100),frameCount=Math.max(1,Math.ceil(b*100-1e-7)-firstFrame);
  const {result}=await c.request('visual',{start:a,end:b,firstFrame,frameCount,mirror:view.mirror,reverse:!!song.reverse,duration:D,noteCount:song.noteCount});
  if(hmpSeekFall!==f||st.closed)return;
  // Reverse requests round to the worker's 10ms source grid. Clip only the
  // outer edge; never fabricate data for a gap.
  if(!result||!(result.end>result.start))throw Error('Empty visual tile');
  await st.put(id,result);
 }catch(e){if(!st.closed){f.retryAt=performance.now()+500;console.warn('Seek 3D Fall tile:',e);}}
 finally{f.busy=null;}})();return f.busy;
}
// STFT uses the exact sample-domain grid even for disjoint, randomly accessed tiles.
function hmpSeekSTFT(src,config){
 const rate=src.rate,decodeRate=src.decodeRate||rate,n=src.channels,frames=Number.isSafeInteger(src.frames)?src.frames:Math.round(src.duration*rate);
 const bytesPerColumn=(config.size/2+3)*n;
 const hops=Math.max(1,Math.min(Math.ceil(rate*2/config.hop),Math.floor(4*1048576/Math.max(1,bytesPerColumn))));
 const tileFrames=hops*config.hop,step=tileFrames/rate,total=Math.ceil(frames/tileFrames);
 let worker=null,wait=null,closed=false;
 const close=()=>{closed=true;worker?.terminate();worker=null;if(wait){wait.reject(new DOMException('Cancelled','AbortError'));wait=null;}};
 const open=async()=>{if(closed)throw new DOMException('Cancelled','AbortError');if(worker)return;
  const wasm=await embeddedFetch('wasm/stft.wasm').then(r=>{if(!r.ok)throw Error('STFT WASM unavailable');return r.arrayBuffer();});
  if(closed)throw new DOMException('Cancelled','AbortError');worker=makeWorker('stft-worker.js');
  worker.onmessage=({data:m})=>{if(m.type==='frames'&&wait){const q=wait;wait=null;q.resolve(m.frames);}else if(m.type==='error'){const q=wait;wait=null;worker?.terminate();worker=null;q?.reject(Error(m.message));}};
  worker.onerror=e=>{const q=wait;wait=null;worker?.terminate();worker=null;q?.reject(Error(e.message||'STFT worker failed'));};
  worker.postMessage({type:'init',rate:decodeRate,channels:n,...config,wasm});
 };
 const send=(data,offset)=>new Promise((resolve,reject)=>{if(closed||!worker){reject(Error('STFT closed'));return;}wait={resolve,reject};try{worker.postMessage({type:'pcm',data,offset},data.map(x=>x.buffer));}catch(e){wait=null;reject(e);}});
 async function read(id){
  const a=id*tileFrames,b=Math.min(frames,a+tileFrames);if(!(b>a))return [];
  // Include the preceding FFT window, aligned to the global hop grid.
  const firstEnd=config.size+Math.max(0,Math.floor((a-config.size)/config.hop)+1)*config.hop;
  const first=firstEnd-config.size,last=config.size+Math.max(0,Math.ceil((b-config.size)/config.hop))*config.hop;
  const block=Math.max(1,Math.min(16384,Math.floor(1048576/(4*n)),Math.floor(decodeRate*2)));
  let out=[];await open();
  for(let pos=first;pos<last;pos+=block){
   if(closed)throw new DOMException('Cancelled','AbortError');
   const len=Math.min(block,last-pos),real=Math.max(0,Math.min(len,frames-pos));
   let raw=real?await src.decode(pos,real):null;
   if(real&&(!raw||raw.length!==n||raw.some(p=>p.length!==real)))throw Error('PCM range not ready');
   const data=Array.from({length:n},(_,c)=>{const p=new Float32Array(len);if(real)p.set(raw[c]);return p;});
   const fs=await send(data,pos);for(const f of fs){if(f.offset<=a)continue;
    const hi=Math.min(b,f.offset),lo=Math.max(a,f.offset===config.size?0:f.offset-config.hop);if(hi>lo)out.push({time:hi/rate,lo:lo/rate,db:f.db});}
  }
  // The first FFT frame covers its initial window, including a short clip.
  return out;
 }
 return {read,close,step,total,rate,decodeRate,n,frames};
}
function hmpSeekSpectrumPump(src,t){
 const plan=hmpSeekActive();if(!plan||!src?.decode||!(src.rate>0)||!src.channels)return false;
 const config=spectrum.config,key=config.size+':'+config.hop;
 if(!hmpSeekSpec||hmpSeekSpec.src!==src||hmpSeekSpec.key!==key){
  if(hmpSeekSpec){hmpSeekSpec.store.close();hmpSeekSpec.close();}
  const job=hmpSeekSTFT(src,config);
  hmpSeekSpec={src,key,...job,store:new HmpSeekTileStore(),busy:null,signature:'',retryAt:0};
 }
 const f=hmpSeekSpec,st=f.store,D=f.frames/f.rate,T=t+spectrum.off;
 if(spectrum.session!==f.session||!f.session){spectrum.worker?.terminate();spectrum.worker=null;spectrum.pending=0;spectrum.wipe();spectrum.bufCh=src.channels;spectrum.channels=src.channels;spectrum.bufRate=f.decodeRate;
  spectrum.session=f.session={rate:f.decodeRate,channels:src.channels,position:0,speed:1};f.signature='';}
 const visible=hmpTileRange(Math.max(0,T-spectrum.span),Math.min(D,T+Math.max(.5,spectrum.span*.25)),f.step,f.total);
 const near=hmpTileRange(Math.max(0,plan.target-30),Math.min(D,plan.target+30),f.step,f.total);st.pin=visible;
 spectrum.setWaveSource(src);
 f.loading=false;for(let i=visible[0];i<visible[1];i++)if(st.peek(i)===undefined){f.loading=true;break;}
 const sig=visible.join(':')+':'+st.rev+':'+spectrum.display;
 if(sig!==f.signature){f.signature=sig;const hist=[];for(let i=visible[0];i<visible[1];i++){const v=st.touch(i);if(v)hist.push(...v);}
  spectrum.hist=hist;spectrum.needReplay=true;spectrum.dirty=true;
  if(spectrum.peaksOn&&!spectrum.sampleDetail())spectrum.repeak();
 }
 if(f.busy||performance.now()<f.retryAt)return true;
 const id=hmpSeekTileNext(st,visible,near,plan.ranges,f.step,f.total,true,Math.max(0,Math.min(f.total-1,Math.ceil(T/f.step)-1)));if(id===null)return true;
 f.busy=(async()=>{try{let v=await st.get(id);if(v!==undefined)return;if(st.closed)return;
  v=await f.read(id);if(st.closed)return;await st.put(id,v);
 }catch(e){if(!st.closed){f.retryAt=performance.now()+250;f.error=String(e?.message||e);}}
 finally{f.busy=null;}})();return true;
}

// The visual buffer (reverse window, look-ahead target, buffer-ready check) follows the 3D view's Display time,
// but never below the 8 s default, so short Display times keep the same prefetch margin as before.
Object.defineProperty(visualTimeline, 'span', { get: () => Math.max(8, Math.min(15, Number(view.span) || 8)) });
// Only one visual request is in flight. The graphics worker owns its own MIDI
// cursor, so MEV audio backpressure cannot shorten the visible note window.
let visualTask = null;
function requestVisual(song, t, request, revision) { if (visualPending)
    return visualTask; const c = visualClient; if (!c || !request)
    return null; visualPending = true; visualTimeline.lastRequest = t; const began=performance.now(); const task = c.request('visual', { ...request, mirror: view.mirror, reverse: !!song.reverse, duration: song.duration, noteCount: song.noteCount }).then(({ result }) => { if (c === visualClient && revision === visualTimeline.revision) {
    visualTimeline.accept(result, player.time,(performance.now()-began)/1000);
    song.visualTimeline = visualTimeline;
} }).finally(() => { if (c === visualClient) {
    visualPending = false;
    visualTask = null;
} }); visualTask = task; return task; }
player.prepareVisual = async (song, position, speed, valid) => { if ($('graphic-mode').value !== 'fall' || !song.streaming || !visualClient || (!player.realtimeMode && !player.output) || song.reverse)
    return; while (valid() && song === player.song && $('graphic-mode').value === 'fall' && visualClient) {
    if(hmpSeekActive()){const task=hmpFallSeekPump(song,position,speed);if(visualTimeline.covers(position,speed,song.duration))return;if(task)await task;else await new Promise(r=>setTimeout(r,20));continue;}
    const revision = visualTimeline.observe(position, `${view.mirror}:${!!song.reverse}`);
    if (visualTimeline.covers(position, speed, song.duration))
        return;
    const task = visualPending ? visualTask : requestVisual(song, position, visualTimeline.aheadRequest(position, speed, song.duration, true), revision);
    if (task)
        await task;
    else
        await new Promise(r => setTimeout(r, 10));
} };
// Chords / key / tempo analysis (a different feature) still has its own limit.
const HMP_SHEET_MAX_SECONDS = 24 * 3600;
function hmpSheetTooBig(song) { return !!song && (song.approximate === true || song.duration > HMP_SHEET_MAX_SECONDS || song.file?.size > 512 * 1048576 * 4); }
async function prepareSheet(song, force = false) { cancelBackground(); if (!song?.streaming || sheetReady(song))
    return; if (sheet.song === song && sheet.pending)
    return sheet.task; const bar = $('load-progress'); bar.hidden = false; bar.value = 0; try {
    const task = sheet.prepare(song, p => { bar.value = p * 100; sheet.lowPriority(player.playing); if (sheetModeSelected()) status(sheetProgressText(bar.value)); });
    conversionUI();
    await task;
    if (sheet.song === song && sheetModeSelected())
        status(player.playing ? 'Score ready' : player.starting ? 'Score ready — preparing audio' : 'Score ready — press Play');
}
catch (e) {
    if (sheet.song === song)
        throw e;
}
finally {
    if (!sheet.pending && !loadClient)
        bar.hidden = true;
    conversionUI();
} }
// Early start (Sheet): playback does not wait for the complete score. It may start as soon as
//   SCORE_START_MARGIN x (estimated remaining render time) < remaining playback duration,
// remaining playback = (duration - position) / speed, estimate = elapsed / progress x (1 - progress) from the measured render progress
// (sheet.renderEta(); ~1 s warm-up), re-evaluated continuously. The 2x margin also pays for the render throttling while audio plays.
const SCORE_START_MARGIN = 2;
let sheetGateEta = null; // not null while Play waits for the rule
let sheetGateBypass = false; // set by the score-editor bridge: its own score panel is the notation view, so Play must not wait for this app's sheet render (large scores never started)
function sheetStartDecision(song, pos = player.pos, speed = player.speed) {
    const eta = sheet.song === song ? sheet.renderEta() : Infinity, left = Math.max(0, song.duration - pos) / Math.max(speed, 1e-6);
    return { ok: Number.isFinite(eta) && SCORE_START_MARGIN * eta < left, eta, left };
}
function sheetProgressText(pct) {
    const p = pct.toFixed(1) + '%';
    if (player.playing) return `Rendering score… ${p}`;
    if (sheetGateEta !== null) return `Preparing score ${p} — playback starts when ready` + (Number.isFinite(sheetGateEta) ? ` (about ${Math.ceil(sheetGateEta)} s left)` : ' (estimating…)');
    return `Preparing score ${p}`;
}
async function sheetStartGate(song, valid = () => true) {
    if (!sheetModeSelected() || !song?.streaming || sheetReady(song)) return;
    const task = prepareSheet(song); let how = 'early';
    // Only the first start of a render is subject to the rule; once playback has begun early (partial pages shown),
    // pause/resume and seeks do not wait again (jumping ahead shows the placeholder instead).
    if (!(sheet.song === song && sheet.part?.show)) {
        let timer = 0;
        const early = new Promise(resolve => {
            const check = () => {
                if (!valid() || !sheetModeSelected()) return resolve('cancel');
                const d = sheetStartDecision(song); sheetGateEta = d.eta;
                if (d.ok || sheetGateBypass) return resolve('early');
                if (sheetModeSelected() && sheet.pending) status(sheetProgressText((sheet.gauge?.p || 0) * 100));
            };
            timer = setInterval(check, 200); check();
        });
        try { how = await Promise.race([task.then(() => 'done'), early]); }
        finally { clearInterval(timer); sheetGateEta = null; }
    }
    if (how === 'early' && sheet.song === song) { sheet.showPartial(); task.catch(e => { if (sheet.song === song) error(e); }); }
}
player.prepareScore = sheetStartGate;
// Local, user-installed DiffSinger voicebanks. One cached job per song and rendering settings.

const HMP_CHIAKI_MANIFEST={"sourceArchiveSha256":"ff2579d02554d253ee95b4e53d16a0918d82afeed23ad35b7a0ea904c8b9c89e","files":[{"path":"Chiaki/dsvariance/embeds/chiaki.emb","size":1536,"method":8,"sha256":"45033694d3d93c587dfb4f69129ec635c270dbe3be80577ceabf0863b6caecf4","required":true,"parts":[{"url":"parts/004-00.bin","size":1477,"sha256":"da4b39b25ad329ac771a3d5a43194e0e25a4b19780dec9fac417c599abed7eb8"}]},{"path":"Chiaki/dsvocoder/chiaki_vocoder_2026.12.1.onnx","size":56762629,"method":8,"sha256":"3880a7bf207da0f02b1f33c5db790f00e62a1cf15789d80298a3652e1fed71eb","required":true,"parts":[{"url":"parts/008-00.bin","size":52655844,"sha256":"2c341b47e5314dbf8122dde24f9f1b23ab1e32e8dea0efe26e8aa13d20e4fe53"}]},{"path":"Chiaki/dsvocoder/vocoder.yaml","size":233,"method":8,"sha256":"5a05b9f53aa671fc244f11839293cb1d287c1fffc3dbb3ccbac896e0ec60af34","required":true,"parts":[{"url":"parts/010-00.bin","size":148,"sha256":"cfb2d18eba6797b3d1005d2b1fcfcd50bcee4109bd41fa8917950168647b10bf"}]},{"path":"Chiaki/dsdur/dsdict-ko.yaml","size":746107,"method":8,"sha256":"85dc6c3128a05261478d2a5c87a4c923d912702f2f7cf0fbddb57a6c9be0e736","required":true,"parts":[{"url":"parts/026-00.bin","size":71815,"sha256":"214cffcd522f4d67d0a6e5afed8539d73f68b6340e89a23e859c5f88c6ef7af8"}]},{"path":"Chiaki/dsdur/dsdict-en.yaml","size":616602,"method":8,"sha256":"54828c43a3c504d8460ceed44caf3d68f7c51288be8de4f595a68b4277ecf06b","required":true,"parts":[{"url":"parts/030-00.bin","size":56191,"sha256":"de8b089719edd1d1b6f6eb6cf8c82c0ade63629a38c7ac60f69c1cb5b41bc667"}]},{"path":"Chiaki/dsdur/embeds/chiaki.emb","size":1536,"method":8,"sha256":"10cdf3359258a59a701b53f6dea2a4b9871dd295acd6367f057c22178fcdeecd","required":true,"parts":[{"url":"parts/044-00.bin","size":1472,"sha256":"984c2fbe3b678f8607e0e3289d3331b7fd37b2f7d831bf6626e30c331c360e19"}]},{"path":"Chiaki/dsdur/dsdict-ja.yaml","size":49595,"method":8,"sha256":"a95cf278e5ddb827cce18fc4dcc1697fd314a25827c3c4a36eb6ba5b585cd819","required":true,"parts":[{"url":"parts/045-00.bin","size":6150,"sha256":"f9161f7a5a87e45de545b44ca3b19ded8dae0aa2a59f8a412b31dea7e4802765"}]},{"path":"Chiaki/dsdur/dsdict-zh.yaml","size":59890,"method":8,"sha256":"7791e99e642b00dc4ac00712ce59a83501bccfb3c6af70f2e3c909b914a6b3aa","required":true,"parts":[{"url":"parts/050-00.bin","size":7199,"sha256":"23e5823512a0f888c3a4880aa7c17681930e7e56e334e49639717c2adbabadd0"}]},{"path":"Chiaki/dspitch/embeds/chiaki.emb","size":1536,"method":8,"sha256":"708a1820ebedd8db8a81435f2cd88581401feded3bb7f10e7667df68ca7d8b6e","required":true,"parts":[{"url":"parts/056-00.bin","size":1474,"sha256":"deacb59cf5f2f25ff8e02f7ef2764de11ff8ee150b9734ed2346e5e3223a54c1"}]},{"path":"Chiaki/files/languages.json","size":315,"method":8,"sha256":"866441da3093cf9b5e65544465222d224b4280986900aebf16093a6ff717f90a","required":true,"parts":[{"url":"parts/062-00.bin","size":152,"sha256":"1d7828e6e5868c10de662c1bb0e819c0d8b324680cc7e122ccf310ba3c3dacf3"}]},{"path":"Chiaki/files/phonemes.json","size":15526,"method":8,"sha256":"e26a102bf7c99ccbf1ee6448b972b9c2927969d382c505e770f9237920db4bf9","required":true,"parts":[{"url":"parts/066-00.bin","size":4158,"sha256":"8806c03408c3f472eec4e14bd9f13922b2ff6834180fd80406d9e5b9bc6e9fbf"}]},{"path":"Chiaki/files/acoustic.onnx","size":205018663,"method":8,"sha256":"0d628df9a59071eef625162e1217541d3722841d6dd1f8d7678a199b2a0fac5c","required":true,"parts":[{"url":"parts/082-00.bin","size":83886080,"sha256":"9d36fa2ac262fe15708c83c5c46433653e1f745b4acfe29d68fc1da71cb90210"},{"url":"parts/082-01.bin","size":83886080,"sha256":"60834a08aa1905f85a5fac0f970e1c0a61bc179e36992b5c8eb828b70dfd1240"},{"url":"parts/082-02.bin","size":16259451,"sha256":"4cc7986e62fbf2cf7ee023f51fc6377aada4951282c3dbd68ad484f9d18bd8ed"}]},{"path":"Chiaki/dsconfig.yaml","size":1127,"method":8,"sha256":"1600e1286a013bd6905dd0ca4e0540e6919d4a925e3a8580629856d89a839f14","required":true,"parts":[{"url":"parts/087-00.bin","size":435,"sha256":"a1dd284305ae4b167cafac069c342282540e8ef81f856284e9299df72f1d89d0"}]},{"path":"Chiaki/embeds/chiaki.emb","size":1536,"method":8,"sha256":"69061a90eb0b079ade03ca6daca26a85eed28e72d7b09607c58fab992ecf95c2","required":true,"parts":[{"url":"parts/089-00.bin","size":1477,"sha256":"e509ec820ea38ebed0bc64eb5b6d7dbf799af4bcba66bdf9df9fd4aefe7a8d76"}]}]};
const HMP_CHIAKI_BASE=new URL(hmpAssetUrl('assets/chiaki/'));
const hmpVoiceFiles=new Map();
let hmpLocalVoiceBank=null;
const hmpVoiceCacheName='hmp-chiaki-v1.8-'+HMP_CHIAKI_MANIFEST.sourceArchiveSha256.slice(0,20);
async function hmpSHA256(blob){
 if(!globalThis.crypto?.subtle)throw Error('Voicebank verification requires HTTPS or localhost.');
 const bytes=await crypto.subtle.digest('SHA-256',await blob.arrayBuffer());
 return Array.from(new Uint8Array(bytes),x=>x.toString(16).padStart(2,'0')).join('');
}
async function hmpCheckBlob(blob,size,sha,label){
 if(blob.size!==size||await hmpSHA256(blob)!==sha)throw Error('Voicebank integrity check failed: '+label);
}
// A stalled download (no bytes for 60 s) must not hold playback hostage: give up so the song plays without the voice.
async function hmpReadStalled(response,signal,ms=60000){
 if(!response.body?.getReader)return response.blob();
 const reader=response.body.getReader(),chunks=[];let timer;
 try{for(;;){
  const r=await Promise.race([reader.read(),new Promise((_,bad)=>{timer=setTimeout(()=>{reader.cancel().catch(()=>{});bad(Error('Voicebank download stalled'));},ms);})]);
  clearTimeout(timer);if(r.done)break;chunks.push(r.value);signal?.throwIfAborted();
 }}finally{clearTimeout(timer);}
 return new Blob(chunks,{type:response.headers.get('content-type')||''});
}
async function hmpGetVoicePart(part,signal,cache){
 signal?.throwIfAborted();
 const url=new URL(part.url,HMP_CHIAKI_BASE).href;
 let hit;try{hit=await cache?.match(url);}catch{}
 if(hit){
  const blob=await hit.blob();
  try{await hmpCheckBlob(blob,part.size,part.sha256,part.url);signal?.throwIfAborted();return blob;}catch(e){if(signal?.aborted)throw e;try{await cache.delete(url);}catch{}}
 }
 // No response headers for 60 s counts as a stalled connection too (the body read has its own watchdog).
 const ac=new AbortController(),relay=()=>ac.abort(signal.reason);signal?.addEventListener('abort',relay,{once:true});
 let timer,response;
 try{
  const got=Promise.resolve(globalThis.hmpFetchAsset?hmpFetchAsset('assets/chiaki/'+part.url,{signal:ac.signal}):fetch(url,{signal:ac.signal,cache:'no-cache'}));
  const guard=new Promise((_,bad)=>{timer=setTimeout(()=>{ac.abort();got.then(r=>r?.body?.cancel?.().catch(()=>{}),()=>{});bad(Error('Voicebank download stalled'));},60000);});
  response=await Promise.race([got,guard]);
 }catch(e){if(signal?.aborted)throw e;throw e?.name==='AbortError'?Error('Voicebank download stalled'):e;}
 finally{clearTimeout(timer);signal?.removeEventListener('abort',relay);}
 if(!response.ok)throw Error('Missing CHiAKi asset '+part.url+' (HTTP '+response.status+')');
 const blob=await hmpReadStalled(response,signal);
 await hmpCheckBlob(blob,part.size,part.sha256,part.url);
 signal?.throwIfAborted();
 try{await cache?.put(url,new Response(blob));}catch{}
 return blob;
}
async function hmpLoadVoiceBank(signal,report=()=>{}){
 if(hmpLocalVoiceBank){
  const files=[],selected=hmpLocalVoiceBank;
  const path=f=>(f.webkitRelativePath||f.name).replace(/\\/g,'/');
  const configs=selected.filter(f=>path(f).split('/').at(-1)==='dsconfig.yaml');
  if(configs.length!==1)throw Error('Select one extracted CHiAKi voicebank folder containing dsconfig.yaml');
  const configPath=path(configs[0]),root=configPath.slice(0,-'dsconfig.yaml'.length);
  for(const entry of HMP_CHIAKI_MANIFEST.files){
   signal?.throwIfAborted();
   const short=entry.path.replace(/^Chiaki\//,'');
   const matches=selected.filter(f=>path(f)===root+short);
   if(matches.length!==1)throw Error((matches.length?'Ambiguous':'Missing')+' local CHiAKi file: '+entry.path);
   const f=matches[0];report('Verifying local voicebank '+entry.path);
   await hmpCheckBlob(f,entry.size,entry.sha256,entry.path);signal?.throwIfAborted();
   files.push(new File([f],entry.path,{type:'application/octet-stream'}));
  }
  return files;
 }
 if(location.protocol==='file:')throw Error('CHiAKi companion assets require a local HTTP server or GitHub Pages.');
 let cache;try{if(globalThis.caches)cache=await caches.open(hmpVoiceCacheName);}catch{}
 const entries=HMP_CHIAKI_MANIFEST.files;
 let total=entries.reduce((n,e)=>n+e.parts.reduce((k,p)=>k+p.size,0),0),done=0;
 const progress=()=>report('Loading CHiAKi voicebank — '+(100*done/total).toFixed(1)+'% ('+(done/1048576).toFixed(1)+' / '+(total/1048576).toFixed(1)+' MiB)');
 const files=[];
 for(const entry of entries){
  signal?.throwIfAborted();
  const existing=hmpVoiceFiles.get(entry.path);
  if(existing){files.push(existing);done+=entry.parts.reduce((n,p)=>n+p.size,0);progress();continue;}
  const parts=[];
  for(const part of entry.parts){parts.push(await hmpGetVoicePart(part,signal,cache));done+=part.size;progress();}
  const joined=new Blob(parts);
  let decoded;
  if(entry.method===0)decoded=joined;
  else if(entry.method===8){if(typeof DecompressionStream!=='function')throw Error('Browser does not support ZIP deflate decoding.');decoded=await new Response(joined.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob();}
  else throw Error('Unsupported CHiAKi ZIP compression method '+entry.method);
  await hmpCheckBlob(decoded,entry.size,entry.sha256,entry.path);
  signal?.throwIfAborted();
  const file=new File([decoded],entry.path,{type:'application/octet-stream'});
  hmpVoiceFiles.set(entry.path,file);
  files.push(file);
 }
 return files;
}

function hmpVocalTimedLyrics(){return (externalLyrics||[]).map(x=>({...x,time:x.time+hmpSubtitleOffset,...(Number.isFinite(x.end)?{end:x.end+hmpSubtitleOffset}:{})}));}
let vocalRevision = 0, vocalJob = null;
let vocalPreviewClient=null, vocalSubtitleFile=null, vocalPreviewAbort=null;
function clearVocal() { vocalRevision++; const job=vocalJob;vocalJob=null;job?.controller?.abort();vocalPreviewAbort?.abort();vocalPreviewAbort=null;job?.client?.close(new DOMException('Cancelled','AbortError'));vocalPreviewClient?.close();vocalPreviewClient=null;$('vocal-alignment').hidden=true; }
function showVocalAlignment(a){if(!a)return;const el=$('vocal-alignment');el.hidden=false;el.textContent=`${a.source} | channel ${a.channel}, track ${a.track}\nEstimated alignment | Cues ${a.matched}/${a.cueCount} | lyric units ${a.mappedUnits}/${a.totalUnits} | vocal segments ${a.noteCount} | large-cue fallback ${a.approximateCues||0}\n`+a.preview.map(n=>`${n.start.toFixed(3)}–${n.end.toFixed(3)} s | MIDI ${n.pitch} | ${n.lyric}`).join('\n');}
$('vocal-local-bank').onchange=()=>{const selected=Array.from($('vocal-local-bank').files||[]);if(!selected.length)return;player.pause();clearVocal();hmpLocalVoiceBank=selected;$('vocal-local-status').textContent=selected.length+' local files selected — checked against HMP manifest at synthesis';};
$('vocal-local-clear').onclick=()=>{player.pause();clearVocal();hmpLocalVoiceBank=null;$('vocal-local-bank').value='';$('vocal-local-status').textContent='Online companion assets';};
const hmpAttachLyrics=f=>run(async()=>{if(!f)return;hmpClearSubtitleUndo();const item=playlist.items.find(x=>x.id===playlist.current);if(!original||!item)throw Error('Open a MIDI file first.');item.subtitle=f;await applySubtitle(item);renderPlaylist();$('vocal-status').textContent='Lyrics attached: '+f.name+' — preview mapping or press Play';});
$('vocal-lyrics-file').onchange=()=>{const f=$('vocal-lyrics-file').files[0];$('vocal-lyrics-file').value='';hmpAttachLyrics(f);};
$('vocal-lyrics-file').addEventListener('click',e=>{if(!hmpCanPick())return;e.preventDefault();hmpPickFiles({id:'hmp-subtitle',types:[{description:'Subtitles',accept:{'text/plain':['.lrc','.srt','.smi','.sami','.vtt','.ass','.ssa']}}]}).then(l=>{if(l?.length)hmpAttachLyrics(l[0]);});});
$('vocal-test').onclick=()=>run(async()=>{
 player.pause();const ctx=synth.ctx;await ctx.resume();vocalPreviewAbort?.abort();vocalPreviewClient?.close();
 const controller=new AbortController();vocalPreviewAbort=controller;const client=new mev_client_js_1.MevClient(makeWorker('singing-worker.js'));vocalPreviewClient=client;const btn=$('vocal-test');btn.disabled=true;
 try{const files=await hmpLoadVoiceBank(controller.signal,p=>{if(vocalPreviewClient===client)$('vocal-status').textContent=p;});const ortFiles=await require('./ort-local.js').getLocalOrt();controller.signal.throwIfAborted();const {result}=await client.request('voice-test',{files,ortFiles,language:$('vocal-language').value},p=>{if(vocalPreviewClient===client)$('vocal-status').textContent=p.progress;});if(vocalPreviewClient!==client)return;const b=ctx.createBuffer(1,result.samples.length,result.rate);b.copyToChannel(result.samples,0);const source=ctx.createBufferSource();source.buffer=b;source.connect(synth.master);source.start();source.onended=()=>source.disconnect();$('vocal-status').textContent=`Voicebank PCM OK — ${result.rate} Hz, peak ${result.peak.toFixed(4)}, RMS ${result.rms.toFixed(4)}`;}catch(e){if(e.name!=='AbortError'){console.warn('[HMP] voicebank test failed',e);$('vocal-status').textContent=hmpVocalFriendly(String(e?.message||e));}}finally{btn.disabled=false;client.close();if(vocalPreviewClient===client)vocalPreviewClient=null;if(vocalPreviewAbort===controller)vocalPreviewAbort=null;}
});
$('vocal-align').onclick=()=>run(async()=>{if(!original?.streaming)throw Error('Open a MIDI file first.');vocalPreviewClient?.close();const song=original,rev=vocalRevision,client=new mev_client_js_1.MevClient(makeWorker('singing-worker.js'));vocalPreviewClient=client;try{const wasm=null;const {result}=await client.request('align',{file:song.file,wasm,lyrics:hmpVocalTimedLyrics(),channel:+$('vocal-channel').value},p=>{if(vocalPreviewClient===client)$('vocal-status').textContent=p.progress;});if(vocalPreviewClient===client&&rev===vocalRevision){showVocalAlignment(result);$('vocal-status').textContent='Lyrics mapped — '+result.noteCount+' vocal segments';}}catch(e){if(vocalPreviewClient===client){console.warn('[HMP] lyric mapping skipped',e);$('vocal-status').textContent=hmpVocalFriendly(String(e?.message||e));}}finally{client.close();if(vocalPreviewClient===client)vocalPreviewClient=null;}});

// Both checkboxes represent the same setting; the transport is the quick access.
function hmpQuickVocalAvailable(){return !!original?.streaming&&!!player.song?.streaming&&hmpMediaKind()==='midi';}
function hmpSyncQuickVocal(){
 $('vocal-quick-row').hidden=!hmpQuickVocalAvailable();
 $('vocal-quick-enabled').checked=$('vocal-enabled').checked;
}
function hmpSetSingingEnabled(enabled){
 enabled=!!enabled;
 $('vocal-enabled').checked=enabled;
 $('vocal-quick-enabled').checked=enabled;
 const song=player.song;
 const midi=hmpQuickVocalAvailable();
 const resume=midi&&(player.playing||player.starting);
 // Capture position before changing the vocal cache. The player's pause() retains current MIDI time.
 if(resume)player.pause();
 clearVocal();
 if(midi&&enabled&&player.pcm)player.pcm=null;
 let message=enabled?'Singing enabled — automatic melody / lyric alignment on Play':'Singing disabled';
 if(enabled&&midi&&(player.output||song.reverse))message='Singing enabled — requires forward internal MIDI audio output';
 $('vocal-status').textContent=message;
 if(midi)status(message);
 if(resume){
  const generation=player.generation;
  return run(()=>{
   // A rapid further toggle, seek, stop or media change must not restart stale playback.
   if(player.song===song&&player.generation===generation&&$('vocal-enabled').checked===enabled)
    return player.play();
  });
 }
}
$('vocal-enabled').onchange=e=>hmpSetSingingEnabled(e.target.checked);
$('vocal-quick-enabled').onchange=e=>hmpSetSingingEnabled(e.target.checked);
for (const id of ['vocal-language','vocal-channel'])
 $(id).onchange=()=>{clearVocal();player.pause();$('vocal-status').textContent=$('vocal-enabled').checked?'Singing enabled — models load only when needed':'Singing disabled';};
function hmpVocalFriendly(m){
 if(/^No timed lyrics/.test(m))return 'No timed lyrics — voicebank not downloaded';
 if(/No melody attacks|no notes could be aligned|No vocal notes mapped|selected vocal melody|Vocal assignment/i.test(m))return 'The lyrics could not be matched to a melody, so the music plays without a voice.';
 if(/voicebank|CHiAKi|Missing|integrity|HTTP|fetch|network|ONNX|ort|WebAssembly|memory|\b(?:PCM|vocoder|acoustic)\b/i.test(m))return 'The singing voice could not be loaded. The music plays without it; check your connection and try again.';
 return 'Singing is not available for this song, so the music plays without a voice.';
}
async function prepareVocal(song){
 if(!song?.streaming||!$('vocal-enabled').checked)return null;
 if(player.output){$('vocal-status').textContent='Singing unavailable for external MIDI output';return null;}
 const key=JSON.stringify([vocalRevision,player.pitch,player.speed,$('vocal-language').value,$('vocal-channel').value,hmpSubtitleOffset]);
 if(vocalJob?.song===song&&vocalJob.key===key)return vocalJob.task;
 clearVocal();
 const job={song,key:JSON.stringify([vocalRevision,player.pitch,player.speed,$('vocal-language').value,$('vocal-channel').value,hmpSubtitleOffset]),controller:new AbortController(),client:null};vocalJob=job;
 const signal=job.controller.signal;
 const check=()=>{signal.throwIfAborted();if(vocalJob!==job)throw new DOMException('Cancelled','AbortError');};
 const report=p=>{if(vocalJob===job){$('vocal-status').textContent=p.progress;if(p.alignment)showVocalAlignment(p.alignment);status(p.progress);}};
 job.task=(async()=>{try{
 const wasm=null;check(); // Paged MIDI cursor reads File in the dedicated worker.
 const client=job.client=new mev_client_js_1.MevClient(makeWorker('singing-worker.js'));conversionUI();
 const {result:alignment}=await client.request('sing-prepare',{file:song.file,wasm,lyrics:hmpVocalTimedLyrics(),channel:+$('vocal-channel').value},report);check();
 if(!alignment?.noteCount){$('vocal-status').textContent='No mapped vocal notes — voicebank not downloaded';return null;}
 showVocalAlignment(alignment);
 const files=await hmpLoadVoiceBank(signal,p=>report({progress:p}));check();
 const ortFiles=await require('./ort-local.js').getLocalOrt();check();
 const {result}=await client.request('sing-render',{files,ortFiles,options:{duration:song.duration,speed:player.speed,pitch:player.pitch,language:$('vocal-language').value}},report);check();
 showVocalAlignment(result.alignment);$('vocal-status').textContent='Singing ready — '+result.alignment.mappedUnits+'/'+result.alignment.totalUnits+' lyric units, '+result.alignment.noteCount+' mapped segments, PCM peak '+result.peak.toFixed(4)+(result.alignment.mappedUnits<result.alignment.totalUnits?' (some lyrics have no matching MIDI notes)':'')+(result.approx?' · Some lyrics were sung by approximation.':'');return result;
 }catch(e){if(e?.name==='AbortError'||signal.aborted){if(vocalJob===job)vocalJob=null;throw e;}if(!/^No timed lyrics/.test(String(e?.message)))console.warn('[HMP] singing skipped',e);if(vocalJob===job){vocalJob=null;const msg=hmpVocalFriendly(String(e?.message||e));$('vocal-status').textContent=msg;status(msg);}return null;}
 finally{job.client?.close();job.client=null;conversionUI();}})();return job.task;
}
player.prepareVocal = prepareVocal;
function conversionUI() { const busy = !!activeConversion || !!loadClient || !!codecLoadAbort || !!videoLoadAbort || sheet.pending || !!vocalJob?.client; const midi=!!original, video=!!player.video; $('score-pdf').hidden=!midi; $('score-pdf').disabled = !midi || sheet.pending; $('wav').hidden=!(midi||video); for(const b of document.querySelectorAll('[data-click="wav"]')){b.hidden=!(midi||video);b.disabled=busy||!(midi||video);} $('wav').disabled = busy || !(midi||video); $('pcm').disabled = busy || !original; $('cancelwav').disabled = !busy; }
async function convert(label, task, externalSignal) {
    cancelBackground(); if (activeConversion)
        throw Error('A conversion is already running. Cancel it first.');
    const controller = new AbortController(), job = { controller, label };
    activeConversion = job;
    conversionUI();
    const abort = () => controller.abort();
    externalSignal?.addEventListener('abort', abort, { once: true });
    if (externalSignal?.aborted)
        abort();
    $('error').textContent = label + ' in progress…';
    try {
        await new Promise(r => setTimeout(r, 0));
        controller.signal.throwIfAborted();
        if (!synth.font)
            await initFont;
        controller.signal.throwIfAborted();
        if (!synth.font)
            throw Error('An SF2 soundfont is required.');
        const value = await task(controller.signal);
        controller.signal.throwIfAborted();
        $('error').textContent = label + ' complete';
        return value;
    }
    catch (e) {
        if (controller.signal.aborted) {
            $('error').textContent = 'Conversion cancelled';
            throw controller.signal.reason;
        }
        throw e;
    }
    finally {
        externalSignal?.removeEventListener('abort', abort);
        if (activeConversion === job)
            activeConversion = null;
        conversionUI();
    }
}
player.prepareProgressivePCM = (song, { speculative = false } = {}) => { cancelBackground();
 const automation=player.automationCurves?.(song)||null;
 const stride=synth.midiStereoMode==='stereo'||(synth.midiStereoMode!=='mono'&&song.file?.size<16*1048576)?2:1;
 const diskForward=song.streaming&&!song.reverse&&(automation||Math.ceil(song.duration/player.speed*+$('rate').value)*stride*4>256*1048576);
 if(diskForward&&$('vocal-enabled').checked)throw Error('Disk MIDI playback does not yet mix lyric singing; disable it first.');
 if (song.streaming && player.pcmJob?.canReuse(player.pos))
    return player.pcmJob; if (player.pcmJob) {
    player.pcmJob.close();
    player.pcmJob = null;
} const label = player.realtimeMode ? 'Preparing audio' : 'PCM conversion'; const diskDeps={note:m=>status(m),Pool:large_pcm_js_1.PCMWorkers,options:large_pcm_js_1.synthesisOptions,wasm:async()=> (await embeddedFetch('wasm/core.wasm')).arrayBuffer(),curves:automation,scan:async(file,rate,wasm,signal,report)=>{const client=new mev_client_js_1.MevClient(makeWorker('large-midi-worker.js')),abort=()=>client.close();signal.addEventListener('abort',abort,{once:true});try{signal.throwIfAborted();return (await client.request('scanWav',{file,wasm,rate,midiCacheBytes:16*1048576},report)).result;}finally{signal.removeEventListener('abort',abort);client.close();}}}; const stream = song.streaming ? (song.reverse?new HMPReversePCM(synth,e=>{player.pause();error(e);},diskDeps):diskForward?new HMPDiskMidiPCM(synth,e=>{player.pause();error(e);},diskDeps):new large_pcm_js_1.LargePCM(synth, e => { player.pause(); error(e); })) : new pcm_progress_js_1.ProgressivePCM(synth, e => { player.pause(); error(e); }), controller = new AbortController(), job = { controller, label, speculative }; if (activeConversion)
    throw Error('A conversion is already running. Cancel it first.'); activeConversion = job; if (song.streaming) {
    stream.reusable = true;
    player.pcmJob = stream;
} conversionUI(); controller.signal.addEventListener('abort', () => { if (player.liveStream === stream)
    player.pause(); stream.close(); }, { once: true }); const finish = () => { if (activeConversion === job) {
    activeConversion = null;
    conversionUI();
} }; stream.onUnderrun = () => { if (stream.mode === 'mev-pcm')
    $('mev-warning').hidden = false; }; const report = (fraction, eta, playing, workers, backend) => { if (activeConversion !== job)
    return; status(backend === 'MEV encoding' ? `Encoding MIDI events ${(fraction / .35 * 100).toFixed(1)}% · ${workers} workers` : fraction === 1 ? label + ' complete' : `${label} ${(fraction * 100).toFixed(1)}% · ETA ${eta.toFixed(1)}s${playing ? ' · Playing' : ''}${workers ? ' · ' + workers + ' workers' : ''}${backend ? ' · ' + backend : ''}`); if (fraction === 1)
    finish(); }; const close = stream.close.bind(stream); stream.close = () => { close(); if (activeConversion === job) {
    status(label + ' cancelled');
    finish();
} }; status(label + ' preparing…'); const renderPos=hmpSeekActive()&&hmpMidiSpectrumMode()&&song.streaming&&!song.reverse&&!diskForward?Math.max(0,player.pos-Math.max(30,spectrum.span)):player.pos; stream.initPromise = stream.init(original || song, renderPos, player.speed, player.pitch, +$('rate').value, hmpReverse(), report, player.realtimeMode && !song.reverse ? 'mev-pcm' : 'pcm').catch(e => { finish(); stream.close(); throw e; }); return stream; };
player.onMevProgress = p => status(`MEV state restoration ${(p * 100).toFixed(1)}%`);
player.prepareMev = prepareMev;
player.onerror = error;
player.preparePCM = async (song, signal) => { try {
    return await convert('PCM conversion', s => (0, audio_render_js_1.renderSong)(original || song, synth, +$('rate').value, 1, player.pitch, hmpReverse(), false, 1, s), signal);
}
catch (e) {
    if (e.name === 'AbortError') {
        player.pause();
        throw e;
    }
    throw e;
} };
conversionUI();
function showSong() { if (!original)
    return; const song = player.song || original; $('info').textContent = `${name} · ${(song.noteCount ?? song.notes.length).toLocaleString()} notes · ${song.tracks} ${song.tracks === 1 ? 'track' : 'tracks'}`; $('clock').textContent = `0:00 / ${Math.floor(song.duration / 60)}:${String(Math.floor(song.duration % 60)).padStart(2, '0')}`; $('seek').max = song.duration || 1; conversionUI(); }


const HMP_FFMPEG_FILES={js:{path:'ffmpeg/ffmpeg-core.js',type:'text/javascript',sha256:'b266ab5b952555881dd6310663986994a182acb2b7ff25cf10a25f7a37ac2b21'},wasm:{path:'ffmpeg/ffmpeg-core.wasm',type:'application/wasm',sha256:'9f57947a5bd530d8f00c5b3f2cb2a3492faa7e5d823315342d6a8656d0a6b7b7'}};
// Second ("extra") FFmpeg core, loaded only when the main core cannot open a file: libdav1d (AV1), libopenmpt (tracker modules), libgme (game music), libopenjpeg.
const HMP_FFMPEG_EXTRA_FILES={js:{path:'ffmpeg/ffmpeg-core-extra.js?v=aaf672cf',type:'text/javascript',sha256:'7cecf476bdca2dd38568a03d605ac08562f6ad0d76753dca2bbbfc6fa8ac28c3'},wasm:{path:'ffmpeg/ffmpeg-core-extra.wasm',type:'application/wasm',sha256:'d1a115dd68657e5f0a9b5c78938710eec06d8bc3a742c4d970ba480e645f71b2'}};
const HMP_EXTRA_EXT=/\.(mod|xm|s3m|it|669|mtm|stm|umx|mptm|okt|far|ult|amf|ams|dbm|dmf|dsm|mdl|med|mt2|psm|ptm|j2b|mo3|vgm|vgz|nsf|nsfe|spc|gbs|hes|kss|ay|sap|gym)$/i;
globalThis.hmpPreferExtraCore=f=>!!f&&HMP_EXTRA_EXT.test(f.name||'');
let hmpFfmpegExtraCache=null;
let hmpFfmpegCoreCache=null;
async function hmpBundledCodecCore(signal){
 signal?.throwIfAborted();
 if(hmpFfmpegCoreCache)return hmpFfmpegCoreCache;
 if(!embeddedAssets['ffmpeg/core.js.gz']||!embeddedAssets['ffmpeg/core.wasm.gz']){
  // Static companion files served next to this page (GitHub Pages); no CDN.
  const get=async({path,type,sha256})=>{
   let r;try{r=await (globalThis.hmpFetchAsset?hmpFetchAsset(path,{signal}):fetch(hmpAssetUrl(path),{signal}));}catch(e){if(e.name==='AbortError'||e.hmpFriendly)throw e;throw Error('FFmpeg decoder file could not be loaded: '+path+(location.protocol==='file:'?' (open HMP from a web server; browsers block file:// requests)':''));}
   if(!r.ok)throw Error('FFmpeg decoder file missing: '+path+' (HTTP '+r.status+')');
   const buf=await r.arrayBuffer();signal?.throwIfAborted();
   const verified=await hmpVerifiedRuntimeBytes(buf,sha256,type==='text/javascript','FFmpeg decoder file '+path);
   signal?.throwIfAborted();
   return new Blob([verified],{type});
  };
  status('Loading FFmpeg decoder (32 MB, first use only)…');
  return hmpFfmpegCoreCache={js:await get(HMP_FFMPEG_FILES.js),wasm:await get(HMP_FFMPEG_FILES.wasm)};
 }
 const unpack=async(name,type)=>{const r=await embeddedFetch(name,{signal});const blob=await new Response(r.body.pipeThrough(new DecompressionStream('gzip')),{headers:{'Content-Type':type}}).blob();signal?.throwIfAborted();return blob;};
 return {js:await unpack('ffmpeg/core.js.gz','text/javascript'),wasm:await unpack('ffmpeg/core.wasm.gz','application/wasm')};
}
globalThis.hmpBundledCodecCore=hmpBundledCodecCore;// hmp-segment-source.js (classic script) reuses the verified storage core
async function hmpBundledExtraCore(signal){
 signal?.throwIfAborted();
 if(hmpFfmpegExtraCache)return hmpFfmpegExtraCache;
 const get=async({path,type,sha256})=>{
  let r;try{r=await (globalThis.hmpFetchAsset?hmpFetchAsset(path,{signal}):fetch(hmpAssetUrl(path),{signal}));}catch(e){if(e.name==='AbortError'||e.hmpFriendly)throw e;throw Error('Extra decoder file could not be loaded: '+path);}
  if(!r.ok)throw Error('Extra decoder file missing: '+path+' (HTTP '+r.status+')');
  const buf=await r.arrayBuffer();signal?.throwIfAborted();
  const verified=await hmpVerifiedRuntimeBytes(buf,sha256,type==='text/javascript','Extra decoder file '+path);
  signal?.throwIfAborted();
  return new Blob([verified],{type});
 };
 status('Loading extra decoder (19 MB, first use only)…');
 return hmpFfmpegExtraCache={js:await get(HMP_FFMPEG_EXTRA_FILES.js),wasm:await get(HMP_FFMPEG_EXTRA_FILES.wasm)};
}
globalThis.hmpBundledExtraCore=hmpBundledExtraCore;
// Audio fallback chain: main FFmpeg core, then the extra core (a tracker/game-music file starts on the extra core).
async function decodeFallback(file,video,signal,quiet){
    if(video)return decodeFallbackCore(file,video,signal,quiet,false);
    const order=hmpPreferExtraCore(file)?[true,false]:[false,true];let first=null;
    for(const extra of order){try{return await decodeFallbackCore(file,video,signal,quiet,extra);}catch(e){if(e.name==='AbortError')throw e;first||=e;}}
    throw first;
}
async function decodeFallbackCore(file,video,signal,quiet,extra){
    if(file.size>512*1024*1024)throw Error('Codec fallback is limited to 512 MiB because the browser decoder stores files in memory.');
    signal?.throwIfAborted();
    const core=await (extra?hmpBundledExtraCore(signal):hmpBundledCodecCore(signal));
    const worker=new Worker(new URL('hmp-ffmpeg-worker.js?v=5232c116',location.href));
    const bar=quiet?{}:$('load-progress');if(!quiet){bar.hidden=false;bar.value=0;}
    try{return await new Promise((resolve,reject)=>{
        const abort=()=>reject(new DOMException('Cancelled','AbortError'));
        signal?.addEventListener('abort',abort,{once:true});
        const finish=(fn,value)=>{signal?.removeEventListener('abort',abort);fn(value);};
        worker.onmessage=({data:d})=>{
            if(d.stage){if(!quiet)status(d.stage);}
            else if(d.progress!==undefined)bar.value=d.progress*100;
            else if(d.error)finish(reject,Error(d.error));
            else if(d.data)finish(resolve,new Blob([d.data],{type:d.type}));
        };
        worker.onerror=e=>finish(reject,Error(e.message||'Codec worker failed'));
        if(signal?.aborted){finish(reject,new DOMException('Cancelled','AbortError'));return;}
        worker.postMessage({op:'legacy',file,video,core,extra});
    });}finally{worker.terminate();bar.hidden=true;}
}
// A native decode that never settles must not hang a load: give up after max(60 s, 3 s per MB).
function hmpDecodeAudio(buf,size){let timer;return Promise.race([ctx.decodeAudioData(buf),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Audio decoder did not respond')),Math.max(60000,(size||0)/1048576*3000));})]).finally(()=>clearTimeout(timer));}
async function decodeMediaAudio(file,signal){
    if(hmpForcedCodecs.get(file)==='audio'){const blob=await decodeFallback(file,false,signal);return hmpDecodeFallbackBlob(blob);}
    try{return await hmpDecodeAudio(await file.arrayBuffer(),file.size);}
    catch(nativeError){signal?.throwIfAborted();try{
        const blob=await decodeFallback(file,false,signal);
        return await hmpDecodeFallbackBlob(blob);
    }catch(e){if(e.name==='AbortError')throw e;throw Error('Native audio decoder and local FFmpeg fallback failed: '+e.message);}}
}
// Many-channel audio (more than the 32 channels WebAudio decodes): a small file (<= 8 MiB, the whole-read limit) is decoded
// by FFmpeg keeping every channel. Playback gets a stereo mix; the spectrogram is fed every channel from the playhead.
const HMP_MC_MAX=8*1048576,hmpMC=new WeakMap(),hmpMCSpec={session:null,job:null,worker:null,base:0,cursor:0,t:-1};
async function hmpWavLayout(blob){
    const d=new DataView(await blob.slice(0,65536).arrayBuffer()),str=(o,n)=>String.fromCharCode(...new Uint8Array(d.buffer,o,n));
    if(d.byteLength<12||str(0,4)!=='RIFF'||str(8,4)!=='WAVE')return null;
    let fmt=null;
    for(let o=12;o+8<=d.byteLength;){
        const id=str(o,4),n=d.getUint32(o+4,true);
        if(id==='fmt '&&o+24<=d.byteLength)fmt={tag:d.getUint16(o+8,true),channels:d.getUint16(o+10,true),rate:d.getUint32(o+12,true),bits:d.getUint16(o+22,true)};
        if(id==='data')return fmt&&fmt.channels?{...fmt,offset:o+8,size:Math.min(n,blob.size-o-8)}:null;
        o+=8+n+(n&1);
    }
    return null;
}
// Stereo mix of N channels: extra channels at half weight, normalised (the same weights as the segmented engine's downmix).
function hmpMCMix(p){
    const N=p.length,n=p[0].length,g=1/(1+(N-2)*.5),L=new Float32Array(n),R=new Float32Array(n);
    for(let i=0;i<n;i++){let e=0;for(let c=2;c<N;c++)e+=p[c][i]*.5;L[i]=(p[0][i]+e)*g;R[i]=(p[1][i]+e)*g;}
    return [L,R];
}
// FFmpeg's WAV output. WebAudio decodes at most 32 channels: more than that is kept whole for the spectrogram, played as stereo.
async function hmpDecodeFallbackBlob(blob){
    const w=await hmpWavLayout(blob);
    if(!w||w.channels<=32)return hmpDecodeAudio(await blob.arrayBuffer(),blob.size);
    if(w.bits!==16||w.tag!==1&&w.tag!==0xFFFE)throw Error(w.channels+' channels in an unsupported decoded layout');
    if(blob.size>HMP_SEG_LARGE)throw Error(w.channels+' channels: file too large to decode whole');
    const dv=new DataView(await blob.arrayBuffer()),N=w.channels,frames=Math.floor(w.size/(2*N)),planes=Array.from({length:N},()=>new Float32Array(frames));
    for(let i=0,k=w.offset;i<frames;i++)for(let c=0;c<N;c++,k+=2)planes[c][i]=dv.getInt16(k,true)/32768;
    const [L,R]=hmpMCMix(planes),audio=new AudioBuffer({numberOfChannels:2,length:frames,sampleRate:w.rate});
    audio.copyToChannel(L,0);audio.copyToChannel(R,1);hmpMC.set(audio,{planes,rate:w.rate,channels:N});
    return audio;
}
const hmpChannelCount=a=>hmpMC.get(a)?.channels??a.numberOfChannels;
function hmpMCActive(){return hmpMC.has(player.audioBuffer);}
const hmpWaveAdapters=new WeakMap();
function hmpAudioWaveSource(buf){
 let src=hmpWaveAdapters.get(buf);if(src)return src;
 const m=hmpMC.get(buf),rate=m?.rate??buf.sampleRate,channels=m?.channels??buf.numberOfChannels,frames=m?.planes[0].length??buf.length;
 src={rate,channels,frames,duration:frames/rate,async decode(first,count){return Array.from({length:channels},(_,c)=>(m?.planes[c]??buf.getChannelData(c)).slice(first,first+count));}};
 hmpWaveAdapters.set(buf,src);return src;
}

// One block per animation frame from the playhead (like the MIDI spectrum feed): restart on a seek, a new buffer or an STFT rebuild.
function hmpMCPump(t){
    const s=hmpMCSpec,buf=player.audioBuffer,m=hmpMC.get(buf);if(!m)return;
    const rate=m.rate,full=m.planes[0].length;
    if(s.session!==spectrum.session||!s.session||s.job!==buf||s.worker!==spectrum.worker||t<s.t-.05||Math.abs(t*rate-s.cursor)>rate*spectrum.span){
        const from=Math.max(0,Math.min(full,Math.floor((t-spectrum.span)*rate)));
        spectrum.start(rate,m.channels,from/rate,1,s.job!==buf||!s.session);
        s.session=spectrum.session;s.job=buf;s.worker=spectrum.worker;s.base=s.cursor=from;}
    s.t=t;
    const target=Math.min(full,Math.floor((t+.3)*rate));
    if(s.cursor<target&&spectrum.worker&&spectrum.pending<2){
        const len=Math.min(2048,target-s.cursor),data=m.planes.map(p=>p.slice(s.cursor,s.cursor+len));
        spectrum.feed(data,s.cursor-s.base);s.cursor+=len;}
}
// True when the first Ogg pages declare a picture stream (Theora or VP8): the file is a video whatever a decoder start-up does.
async function hmpOggHasVideo(file){try{const b=new Uint8Array(await file.slice(0,8192).arrayBuffer());if(String.fromCharCode(...b.subarray(0,4))!=='OggS')return false;const t=String.fromCharCode(...b);return t.includes('\x80theora')||t.includes('OVP80');}catch{return false;}}
async function readVideoMetadata(v,url,signal){
    signal.throwIfAborted();
    await new Promise((resolve,reject)=>{
        let timeout;
        const cleanup=()=>{clearTimeout(timeout);signal.removeEventListener('abort',abort);v.removeEventListener('loadeddata',ok);v.removeEventListener('error',bad);};
        const ok=()=>{if(v.currentSrc!==url)return;cleanup();resolve();},bad=()=>{if(v.src!==url||(v.currentSrc&&v.currentSrc!==url)||!v.error)return;cleanup();reject(Error('Native video decoder: '+(v.error.message||'unsupported codec')));},abort=()=>{cleanup();reject(new DOMException('Cancelled','AbortError'));};
        signal.addEventListener('abort',abort,{once:true});v.addEventListener('loadeddata',ok);v.addEventListener('error',bad);
        timeout=setTimeout(()=>{cleanup();reject(Error('Video decoder did not produce a frame'));},30000);
        v.preload='auto';v.src=url;v.load();
    });
}

function clearVideo() { videoLoadAbort?.abort(); videoLoadAbort = null; const v = $('video'); v.pause(); v.removeAttribute('src'); v.load(); v.hidden = true; if (videoURL)
    URL.revokeObjectURL(videoURL); videoURL = null; player.video = null; }
let hmpVisualSession = null;
globalThis.hmpVisualSessionNow = () => hmpVisualSession;
const hmpSlideshowOpen = file => { if (/\.(pptx|pptm|ppsx|ppsm|potx|potm|ppt|pps|pot|odp|otp|fodp)$/i.test(file?.name || '')) import('./visual-viewers/slideshow/slideshow.mjs?v=98774c3c').then(m => m.installSlideshow()).catch(() => {}); }; // slide show (F5): loaded only when a presentation is opened
function hmpVisualTransport(active) {
    for (const id of ['play', 'replay', 'back', 'forward', 'seek']) $(id).disabled = active;
    $('clock').hidden = active;
    $('play-menu').hidden = active; // pictures, documents and drawings have nothing to play
    $('stop').textContent = active ? 'Close' : 'Stop';
}
function hmpVisualCleanup(cleanup) {
    try { cleanup?.(); } catch (e) { console.warn('Visual viewer cleanup failed', e); }
}
function hmpCloseVisual() {
    const session = hmpVisualSession;
    if (!session) return;
    hmpVisualSession = null;
    globalThis.hmpVisualInfo = '';
    session.controller.abort();
    hmpVisualCleanup(session.cleanup);
    session.container.remove();
    session.picCleanup?.(); session.implicit?.destroy(); session.docEdit?.destroy(); session.editBar?.remove(); $('hmp-visual-stage').classList.remove('hmp-has-editbar');
    $('hmp-visual-stage').hidden = true;
    $('cad-graphic-controls').hidden = true;
    hmpVisualTransport(false);
    hmpSettingsVisibility();
}
// ---- Click-to-edit for documents (module loads on first click; original files are never changed) ----
const HMP_EDIT_NO_PDF = 'PDF text cannot be changed here. Copy the text instead.';
const HMP_EDIT_NO_OLD = 'This older file type cannot be edited here. Open it and save a copy as DOCX, PPTX or ODT first.';
function hmpEditInfo(file) {
    const ext = hmpExtOf(file), raw = hmpRawExt(file);
    const zip = /^(docx|docm|dotx|dotm)$/.test(raw) ? 'docx' : /^(pptx|pptm|ppsx|ppsm|potx|potm)$/.test(raw) ? 'pptx' : /^(odt|ott|odp|otp)$/.test(raw) ? 'odf' : raw === 'hwpx' ? 'hwpx' : null;
    if (zip) return { mode: zip, pics: true };
    // Spreadsheets (grid view): no text editing here (the grid edits cells itself), but pictures can be dropped on cells (visual-viewers/sheet-picture-edit.mjs).
    if (/^(xlsx|xlsm|xltx|xltm|xls|xlt|ods|ots|fods|csv|tsv)$/.test(raw)) return { mode: 'sheet', pics: true, sheet: true };
    if (HMP_MD_EXT.has(raw) && !hmpKnownText.has(file)) return { mode: 'md', pics: true };
    // Rebuild-on-save formats: click and type in the view; Save As writes a NEW file (rtf, hwpx, docx, pptx, pdf).
    const rbk = ext === 'pdf' ? 'pdf' : { rtf: 'rtf', hwp: 'hwp', doc: 'doc', dot: 'doc', ppt: 'ppt', pps: 'ppt' }[raw] || null;
    if (rbk) return { mode: 'rebuild', kind: rbk, pics: true };
    if (ext === 'pdf') return { no: HMP_EDIT_NO_PDF };
    // Pictures can be added to every document type, also those whose text cannot be edited here (picture-only path in doc-edit.mjs).
    if (/^(odg|otg|fodg)$/.test(raw)) return { no: 'Drawings are viewed only. You can still add and change pictures.', pics: { mode: 'pics', kind: raw === 'fodg' ? 'flatodf' : 'odg' } };
    if (/^(fodt|fodp)$/.test(raw)) return { no: 'The text of this older file type cannot be edited here, but its pictures can. To edit the text, save a copy as DOCX, PPTX or ODT.', pics: { mode: 'pics', kind: 'flatodf' } };
    if (/^(tex|ltx|latex)$/.test(raw)) return { no: 'The typeset page is viewed only. You can still add pictures.', pics: { mode: 'pics', kind: 'tex' } };
    if (raw === 'dvi') return { no: 'DVI pages are viewed only. You can still add pictures; the copy is saved as a PDF.', pics: { mode: 'pics', kind: 'dvi' } };
    if (/^(wps|wpd|hwpml|pages|key)$/.test(raw)) return { no: HMP_EDIT_NO_OLD };
    if (ext === 'txt' || ext === 'html' || HMP_CODE_EXT.has(ext)) return { mode: 'text', pics: /^(txt|text|log|nfo|asc|ascii|utf8|x?html?)$/.test(raw) };
    return null;
}
function hmpDocEditAttach(session, file) {
    if (session.kind !== 'document') return;
    const info = hmpEditInfo(file);
    if (!info) return;
    if (info.pics && session.container?.querySelector('[data-hmp-no-pictures]')) return; // the view drew no pages (e.g. a damaged DVI): the friendly note alone, no picture bar
    if (!document.getElementById('hmp-editbar-css')) {
        const st = document.createElement('style'); st.id = 'hmp-editbar-css';
        st.textContent = '#hmp-visual-stage.hmp-has-editbar{display:flex;flex-direction:column}#hmp-visual-stage.hmp-has-editbar>div:not(.hmp-editbar){flex:1 1 0;min-height:0;height:auto}#hmp-visual-stage.hmp-has-editbar>.hmp-editbar{flex:none;height:auto}.hmp-editbar{display:flex;flex-wrap:wrap;gap:6px 8px;align-items:center;padding:5px 8px;background:#e9edf3;color:#111;font:14px system-ui,sans-serif;border-bottom:1px solid #b9c2d0}.hmp-editbar button{font:inherit;padding:4px 10px;min-height:32px;color:#111}.hmp-editbar button:disabled{color:#7b8496}.hmp-editbar [hidden]{display:none}.hmp-editbar button[aria-pressed=true]{background:#1a6fd6;color:#fff}';
        st.textContent += '.hmp-chip button svg{display:none}@media (max-width:600px){.hmp-chip{flex-wrap:nowrap;gap:2px;max-width:calc(100% - 128px)}.hmp-editbar.hmp-chip button{font-size:0;min-width:36px;padding:2px 3px}.hmp-chip button svg{display:block}.hmp-editbar.hmp-chip .hde-reason{flex:0 1 auto;font-size:12px}.hmp-editbar.hmp-chip .hde-reason:empty{display:none}.hmp-chip>span:first-child{font-size:12px;white-space:nowrap}.hmp-pic-status{display:none!important}.hde-toast{bottom:68px!important}.hde-chip{font-size:0!important;padding:5px 12px!important}.hde-chip::after{content:"Save as\\2026";font-size:13px}}@media (max-width:380px){.hde-chip{bottom:68px!important}.hde-toast{bottom:112px!important}.hmp-chip{max-width:calc(100% - 32px)}}';
        document.head.append(st);
    }
    const host = $('hmp-visual-stage'), bar = document.createElement('div');
    bar.className = 'hmp-editbar hmp-chip';
    const SVG = d => '<svg viewBox="0 0 16 16" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + d + '</svg>';
    // Phone width: the label becomes an SVG icon (same style as the picture toolbar, no emoji fonts needed); the label stays as title and aria-label.
    const ICO = { 'Insert picture…': SVG('<rect x="1.5" y="2.5" width="13" height="11" rx="1.5"/><circle cx="5.5" cy="6.5" r="1.3"/><path d="M2 12l4-4 3 3 2-2 3.5 3.5"/>'), Undo: SVG('<path d="M3 8a5 5 0 1 0 1.6-3.7M3 2.5v3h3"/>'), Redo: SVG('<path d="M13 8a5 5 0 1 1-1.6-3.7M13 2.5v3h-3"/>'), 'Revert all': SVG('<path d="M3.5 3.5l9 9M12.5 3.5l-9 9"/>') };
    const mk = (t, title) => { const b = document.createElement('button'); b.type = 'button'; if (ICO[t]) b.insertAdjacentHTML('afterbegin', ICO[t]); b.append(t); b.title = title || t; b.setAttribute('aria-label', t.replace('…', '')); return b; };
    const count = document.createElement('span'), undo = mk('Undo'), redo = mk('Redo'), revert = mk('Revert all'), reason = document.createElement('span');
    const picOk = !!info.pics && !info.pics.unsupported, insertPic = mk('Insert picture…', 'Add a picture from your computer. You can also drag a picture file onto the page, or paste one.');
    insertPic.hidden = !picOk; insertPic.dataset.hmpInsertPicture = '1';
    count.setAttribute('aria-live', 'polite'); reason.className = 'hde-reason';
    bar.append(count, insertPic, undo, redo, revert, reason);
    // A small floating strip (not a toolbar row), so the page does not jump when the first edit makes it appear.
    bar.style.cssText = 'position:absolute;inset:auto auto 14px 16px;width:auto;height:auto;z-index:12;border:1px solid #b9c2d0;border-radius:6px;box-shadow:0 1px 4px #0003;padding:3px 6px';
    if (getComputedStyle(host).position === 'static') host.style.position = 'relative';
    host.insertBefore(bar, session.container); session.editBar = bar;
    // The strip floats over the page: when a selected picture or the active cell of a sheet is under it, it fades and lets presses through (so a press meant for a cell never hits Undo).
    const dodge = () => {
        if (hmpVisualSession !== session || !bar.isConnected) { clearInterval(dodgeT); return; }
        // Furniture at the bottom of the page (a sheet's tab bar and horizontal scrollbar) is never covered: the strip rises above it.
        { const gb = session.container.querySelector('.hsg-body'), hr = host.getBoundingClientRect(); const want = gb && hr.height ? Math.max(14, Math.round(hr.bottom - gb.getBoundingClientRect().bottom + 22)) : 14; if (bar.dataset.hmpBottom !== String(want)) { bar.dataset.hmpBottom = String(want); bar.style.bottom = want + 'px'; } }
        // a PDF's page-thumbnail panel (the views manager inside the viewer frame) is never covered either: the strip moves right of it while it is open
        { let left = 16; try { const fr = session.container.tagName === 'IFRAME' ? session.container : session.container.querySelector('iframe'), sb = fr?.contentDocument?.getElementById('viewsManager'); if (sb && !sb.hidden && sb.getBoundingClientRect().width) { const w = sb.getBoundingClientRect().right + fr.getBoundingClientRect().left - host.getBoundingClientRect().left; if (w > 0) left = Math.round(w) + 16; } } catch {} if (bar.dataset.hmpLeft !== String(left)) { bar.dataset.hmpLeft = String(left); bar.style.left = left + 'px'; } }
        let hit = false; const r = bar.getBoundingClientRect();
        if (bar.style.display !== 'none' && r.width) for (const q of document.querySelectorAll('.hmp-pic[data-sel],.hsg-act')) {
            if (q.hidden) continue; const x = q.getBoundingClientRect();
            if (x.width && !(x.right < r.left - 4 || x.left > r.right + 4 || x.bottom < r.top - 4 || x.top > r.bottom + 4)) { hit = true; break; }
        }
        if (!hit && bar.style.display !== 'none' && r.width) {   // the text being edited (caret / focused box) under the strip
            const a = document.activeElement, sel_ = getSelection(); let q = a && a !== document.body && session.container.contains(a) && !bar.contains(a) ? a.getBoundingClientRect() : null;
            try { if (!q && sel_?.rangeCount && session.container.contains(sel_.anchorNode)) { const g = sel_.getRangeAt(0).getBoundingClientRect(); if (g.height) q = g; } } catch {}
            if (q && q.width !== undefined && q.height < 160 && !(q.right < r.left - 4 || q.left > r.right + 4 || q.bottom < r.top - 4 || q.top > r.bottom + 4)) hit = true;
        }
        bar.style.opacity = hit ? '.3' : ''; bar.style.pointerEvents = hit ? 'none' : '';
    };
    const dodgeT = setInterval(dodge, 300); setTimeout(dodge, 0); addEventListener('resize', dodge); for (const t of ['pointerup', 'keyup']) document.addEventListener(t, () => setTimeout(dodge, 30), true);
    let sync = () => {
        const de = session.docEdit, n = de ? de.count() : 0, np = de?.pictureEditCount?.() ?? de?.pictureCount?.() ?? 0, nt = n - np, pl = (k, w) => k + ' ' + w + (k === 1 ? '' : 's');
        count.textContent = [nt ? pl(nt, 'text edit') : '', np ? pl(np, 'picture') : ''].filter(Boolean).join(' · ');
        undo.hidden = redo.hidden = revert.hidden = !de || !(n || de.canUndo() || de.canRedo());
        undo.disabled = !de?.canUndo(); redo.disabled = !de?.canRedo(); revert.disabled = !n;
        bar.style.display = undo.hidden && !reason.textContent && insertPic.hidden ? 'none' : 'flex'; // no tool strip until there is something to undo or say (or pictures can be added)
    };
    // Click-to-edit is the only way to edit: clicking in the text (or typing after selecting some) puts the caret in place.
    session.editInfo = info;
    const implicitSync = () => session.implicit?.update();
    if (!info.sheet) import('./visual-viewers/doc-implicit.mjs?v=d3bad464').then(m => {
        if (hmpVisualSession !== session) return;
        session.implicit = m.attachImplicit({ session, begin: () => hmpDocEditBegin(), getEdit: () => session.docEdit, saveAs: () => $('file-save-as').click(), blocked: () => !!document.querySelector('dialog[open]:not(#playlist):not(.hmp-offline-banner)') });
        implicitSync();
    }).catch(e => console.warn('[HMP] click-to-edit unavailable', e));
    const sync0 = sync; sync = () => { sync0(); implicitSync(); };
    sync();
    undo.onclick = () => { session.docEdit?.undo(); sync(); };
    redo.onclick = () => { session.docEdit?.redo(); sync(); };
    revert.onclick = () => { session.docEdit?.revert(); sync(); };
    let pending = null;
    // opts.pics: the person dropped / pasted / chose a picture, so start the editor that places pictures (also when the text cannot be edited).
    const hmpDocEditBegin = opts => pending ||= (async () => {
        if (session.docEdit) { sync(); return session.docEdit; }
        const picOnly = !!(opts?.pics && info.pics && info.pics.mode === 'pics');
        if (info.no && !picOnly) return null;
        reason.textContent = picOnly || opts?.pics ? 'Preparing pictures…' : 'Preparing text editing…'; session.editMessage = null; sync();
        try {
            const m = await import(new URL('visual-viewers/doc-edit.mjs?v=214d5a4d', location.href).href);
            const de = await m.startEditing({ file, mode: picOnly ? 'pics' : info.mode, kind: picOnly ? info.pics.kind : info.kind, ext: hmpRawExt(file), container: session.container, picturesFallback: !!opts?.pics, status: t => { reason.textContent = t; }, toast: t => session.implicit?.note(t), onChange: sync });
            if (hmpVisualSession !== session) { de.destroy(); return null; }
            session.docEdit = de; reason.textContent = picOnly ? info.no : ''; return de;
        } catch (e) {
            console.warn('[HMP] text editing unavailable', e);
            reason.textContent = session.editMessage = e?.friendly ? e.message : 'Text editing is not available for this file. You can still read it.';
            return null;
        } finally { pending = null; sync(); }
    })();
    // ---- pictures: drag a picture file onto the page, paste one, or use the button. The picture module loads on the first of these. ----
    if (info.pics) {
        const say = t => { if (session.implicit) session.implicit.note(t); else reason.textContent = t; };
        const live = () => hmpVisualSession === session && session.container.isConnected;
        let ctl = null, loading = null, kmod = null;
        const wire = () => loading ||= (async () => {
            if (info.pics.unsupported) { say(info.no); return null; }
            // The picture module and everything it needs load side by side with the text editor (they only need the file), not after it.
            const modP = import(new URL('visual-viewers/doc-picture.mjs?v=ff310b78', location.href).href); modP.then(m => m.warm?.(hmpRawExt(file))).catch(() => {});
            const de = session.docEdit || await hmpDocEditBegin({ pics: true });
            if (!de) { say(session.editMessage || "Pictures can't be added to this file."); return null; }
            if (!live()) return null;
            const m = await modP;
            ctl = session.pics = de.pics = await m.attachDocPictures({ session, de, file, ext: hmpRawExt(file), toast: say, onChange: sync });
            return ctl;
        })().finally(() => { loading = null; });
        const whenReady = f => { if (ctl) return f(ctl); return wire().then(c => c && f(c)); };
        const inView = (x, y) => { const r = session.container.getBoundingClientRect(); return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom; };
        const looksLikePicture = dt => { // while dragging, the browser shows only types: a picture file, or an address / web page piece dragged from a page
            if (!dt) return false; const t = [...(dt.types || [])];
            if (t.includes('Files')) { const f = [...(dt.items || [])].filter(i => i.kind === 'file'); return !f.length || f.some(i => !i.type || /^image\//.test(i.type)); }
            return t.includes('text/uri-list') || t.includes('text/html');
        };
        let shield = null, shieldTimer = 0;
        const hideShield = () => { clearTimeout(shieldTimer); shield?.remove(); shield = null; };
        const showShield = () => { // a sandboxed page or the PDF reader would swallow the drop: a see-through cover over the view receives it
            if (shield) return; const r = session.container.getBoundingClientRect();
            shield = Object.assign(document.createElement('div'), { className: 'hmp-pic-shield', textContent: 'Drop the picture here' });
            shield.style.cssText = `position:fixed;left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px;z-index:30;background:rgba(26,111,214,.10);outline:3px dashed #1a6fd6;outline-offset:-3px;display:flex;align-items:center;justify-content:center;font:600 16px system-ui,sans-serif;color:#0d4a99`;
            shield.addEventListener('dragover', e => { e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = 'copy'; clearTimeout(shieldTimer); shieldTimer = setTimeout(hideShield, 700); });
            shield.addEventListener('dragleave', e => { if (!shield?.contains(e.relatedTarget)) hideShield(); });
            document.body.append(shield); shieldTimer = setTimeout(hideShield, 1500);
        };
        const onDrag = e => {
            if (!live() || !looksLikePicture(e.dataTransfer) || !inView(e.clientX, e.clientY) || document.querySelector('dialog[open]:not(#playlist):not(.hmp-offline-banner)')) return;
            e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = 'copy'; if (e.type === 'dragenter') showShield(); else if (shield) { clearTimeout(shieldTimer); shieldTimer = setTimeout(hideShield, 700); }
        };
        const onDrop = e => { // must decide at once (before the app's own drop handler runs)
            const dt = e.dataTransfer; if (!live() || !looksLikePicture(dt) || !inView(e.clientX, e.clientY)) { hideShield(); return; }
            const all = [...(dt.files || [])], pics = all.filter(isImg);
            if (all.length && !pics.length) { hideShield(); return; } // not a picture: the app opens it as it always does
            e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation(); hideShield();
            const pack = { files: pics, uri: dt.getData('text/uri-list') || '', html: dt.getData('text/html') || '', x: e.clientX, y: e.clientY };
            if (!pack.files.length && !pack.uri && !pack.html) return;
            if (info.pics.unsupported) { say(info.no); return; }
            whenReady(c => c.dropped(pack));
        };
        const onPaste = e => {
            if (!live() || document.querySelector('dialog[open]:not(#playlist):not(.hmp-offline-banner)')) return;
            const fs = [...(e.clipboardData?.files || [])].filter(isImg); if (!fs.length) return;
            const a = document.activeElement; if (a && a !== document.body && !session.container.contains(a) && a.closest?.('input,textarea,select')) return;
            e.preventDefault(); e.stopPropagation(); if (info.pics.unsupported) { say(info.no); return; } whenReady(c => c.pasted(fs));
        };
        const picInput = Object.assign(document.createElement('input'), { type: 'file', multiple: true, accept: 'image/*', hidden: true }); picInput.style.display = 'none'; picInput.tabIndex = -1; // a rule that sets display on the strip's children must not show the raw file box
        picInput.addEventListener('change', () => { const fs = [...picInput.files]; picInput.value = ''; if (fs.length) whenReady(c => c.pasted(fs)); });
        import('./visual-viewers/doc-picture-keys.mjs?v=2b61863c').then(m => { kmod = m; picInput.accept = m.PICK_ACCEPT; }); // tiny module: tells a picture file from other files without loading the picture UI
        const isImg = f => (kmod ? kmod.isImageFile(f) : /^image\//.test(f.type || ''));
        bar.append(picInput);
        insertPic.onclick = () => { if (info.pics.unsupported) { say(info.no); return; } picInput.click(); }; // the file chooser opens right away (it needs this very click)
        for (const t of ['dragenter', 'dragover']) document.addEventListener(t, onDrag, true);
        document.addEventListener('drop', onDrop, true); document.addEventListener('paste', onPaste, true);
        // The first press on the document loads the picture tools and selects the picture under the pointer in that same click (existing pictures can be clicked).
        const onFirstPress = (e, ox = 0, oy = 0) => {
            if (ctl || loading || !live() || info.pics.unsupported || (e.button != null && e.button !== 0) || e.target?.closest?.('dialog,.hmp-editbar')) return;
            const x = e.clientX + ox, y = e.clientY + oy; if (!inView(x, y) || document.querySelector('dialog[open]:not(#playlist):not(.hmp-offline-banner)')) return;
            // At once: a small note at the pointer, so the click never looks dead while the tools load (gone when they are ready).
            let note = null;
            if (!ctl) { note = Object.assign(document.createElement('div'), { className: 'hmp-pic-preparing', textContent: 'Preparing pictures…', role: 'status' }); note.style.cssText = `position:fixed;z-index:40;left:${Math.max(4, Math.min(innerWidth - 150, x + 10))}px;top:${Math.max(4, Math.min(innerHeight - 30, y + 14))}px;font:13px system-ui,sans-serif;padding:3px 9px;border-radius:4px;background:#1a3d6e;color:#fff;box-shadow:0 1px 4px #0004;pointer-events:none`; document.body.append(note); setTimeout(() => note?.remove(), 8000); }
            const pp = globalThis.hmpPicPress = { x, y, t: performance.now(), hit: undefined };   // the text editor waits for this verdict before it opens a box for the same click
            pp.done = whenReady(c => c.press(x, y)).then(h => { pp.hit = !!h; }).catch(() => { pp.hit = false; }).finally(() => note?.remove());
        };
        const pressMain = e => onFirstPress(e);
        document.addEventListener('pointerdown', pressMain, true);
        const framed = new Set();
        const hookFramePress = setInterval(() => {
            if (ctl || !live()) { if (ctl) clearInterval(hookFramePress); return; }
            for (const f of session.container.querySelectorAll('iframe')) { let d; try { d = f.contentDocument; } catch { continue; } if (!d || framed.has(d)) continue; framed.add(d); d.addEventListener('pointerdown', e => { const r = f.getBoundingClientRect(); onFirstPress(e, r.left + f.clientLeft, r.top + f.clientTop); }, true); }
        }, 800);
        session.picCleanup = () => { clearInterval(hookFramePress); document.removeEventListener('pointerdown', pressMain, true); for (const t of ['dragenter', 'dragover']) document.removeEventListener(t, onDrag, true); document.removeEventListener('drop', onDrop, true); document.removeEventListener('paste', onPaste, true); hideShield(); session.pics?.destroy(); session.pics = null; };
        if (info.pics.unsupported || info.no) { reason.textContent = info.no; sync(); }
    }
    if (info.no) { if (!info.pics) { reason.textContent = info.no; } sync(); return; }
    // Notepad-style menus, Find/Replace, Go To, status bar, save with encoding (visual-viewers/notepad/): plain text and code files
    if (info.mode === 'text' && !/^x?html?$/i.test(hmpRawExt(file))) import('./visual-viewers/notepad/notepad-ui.mjs?v=94e00ada').then(m => {
        if (hmpVisualSession !== session) return;
        m.attachNotepad({ session, stage: host, begin: () => hmpDocEditBegin(), getEdit: () => session.docEdit, saveAs: () => $('file-save-as').click(), openFile: f => globalThis.hmpOpenLocalFile?.(f), note: (t, ms) => session.implicit?.note(t, ms), autoBegin: hmpExtOf(file) === 'txt' });
    }).catch(e => console.warn('[HMP] Notepad tools unavailable', e));
}
window.addEventListener('beforeunload', e => { if (hmpVisualSession?.docEdit?.dirty()) { e.preventDefault(); e.returnValue = ''; } });
async function hmpOpenVisual(file, mount) {
    const container = document.createElement('div');
    const host = $('hmp-visual-stage');
    const controller = new AbortController();
    const session = hmpVisualSession = { container, controller, cleanup: null, file, kind: hmpViewerKind(hmpExtOf(file)) || 'document' };
    hmpSlideshowOpen(file);
    // A viewer that fails after mounting reports it here; the page status then shows the friendly text instead of 'Loaded: <name>'.
    container.addEventListener('hmp-viewer-failed', e => { if (hmpVisualSession === session) status(String(e.detail)); });
    host.append(container);
    host.hidden = false;
    $('cad-graphic-controls').hidden = !HMP_CAD_EXT.has(hmpExtOf(file)) || HMP_KICAD_EXT.has(hmpExtOf(file)) || hmpExtOf(file) === 'svg';
    hmpVisualTransport(true);
    hmpSettingsVisibility();
    try {
        const largeHwpx = /\.hwpx$/i.test(file.name) && file.size > 8 * 1024 * 1024;
        if (session.kind !== 'image' && !HMP_KICAD_EXT.has(hmpExtOf(file)) && !largeHwpx) await globalThis.hmpViewerSw;
        controller.signal.throwIfAborted();
        const cleanup = await mount(file, container, { signal: controller.signal });
        if (typeof cleanup !== 'function') throw new TypeError('Visual viewer must return a cleanup function.');
        if (hmpVisualSession !== session) {
            hmpVisualCleanup(cleanup);
            return false;
        }
        session.cleanup = cleanup;
        try { hmpDocEditAttach(session, file); } catch (e) { console.warn('[HMP] edit bar failed', e); }
        const surface = container.querySelector('canvas,img');
        const raster = surface?.hmpSaveAsRaster;
        let width = raster?.width ?? surface?.naturalWidth ?? surface?.width;
        let height = raster?.height ?? surface?.naturalHeight ?? surface?.height;
        if (/\.(psd|psb)$/i.test(file.name)) {
            try { const h = new DataView(await file.slice(0, 26).arrayBuffer()); width = h.getUint32(18); height = h.getUint32(14); } catch {}
        }
        const size = hmpFormatSize(file.size);
        session.visualInfo = file.name + (width && height ? ` · ${width.toLocaleString()} × ${height.toLocaleString()}` : '') + ` · ${size}`;
        globalThis.hmpVisualInfo = session.visualInfo;
        return true;
    } catch (e) {
        if (hmpVisualSession !== session) return false;
        hmpCloseVisual();
        if (e?.name === 'AbortError' || e?.hmpFriendly) throw e;
        console.error('[HMP] visual viewer failed for ' + file.name, e);
        throw hmpFriendlyError('"' + file.name + '" could not be displayed. It may be damaged or not a real .' + hmpExtOf(file) + ' file. Try reloading the page or saving the file again.', e);
    }
}
window.addEventListener('pagehide', e => { if (!e.persisted) hmpCloseVisual(); });
// Print (File > Print..., Ctrl/Cmd+P): only a small shim here; the module (visual-viewers/print-job.mjs) loads on first use.
globalThis.hmpPrint = {
    active: () => !!(hmpVisualSession && hmpVisualSession.container.isConnected && hmpVisualSession.cleanup),
    async open() {
        const s = hmpVisualSession;
        if (!this.active()) { this.note('Printing works for documents, pictures and drawings. Open one first, then press Ctrl+P.'); return; }
        try { await (await import('./visual-viewers/print-job.mjs')).openPrintDialog({ container: s.container, file: s.file, kind: s.kind }); }
        catch (e) { console.warn('[HMP] print dialog failed', e); this.note('Printing is not available right now. Please reload the page and try again.'); }
    },
    // The status line is rewritten by the player within a second, so a short-lived notice is used instead.
    note(text) {
        document.getElementById('hmp-print-note')?.remove();
        const n = document.createElement('div'); n.id = 'hmp-print-note'; n.setAttribute('role', 'status'); n.textContent = text;
        n.style.cssText = 'position:fixed;left:50%;bottom:44px;transform:translateX(-50%);max-width:min(560px,calc(100vw - 24px));padding:8px 12px;background:#222;color:#fff;border-radius:3px;box-shadow:0 2px 8px #0006;z-index:50;font:12px Segoe UI,sans-serif';
        document.body.append(n); setTimeout(() => n.remove(), 6000);
    },
    // The built-in PDF reader prints every page; its own Ctrl+P and Print button are redirected here (called by the PDF viewer for each frame).
    hook(win) {
        try {
            win.addEventListener('keydown', e => { if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && (e.code === 'KeyP' || String(e.key).toLowerCase() === 'p')) { e.preventDefault(); e.stopImmediatePropagation(); this.open(); } }, true);
            win.print = () => this.open();
            win.addEventListener('keydown', globalThis.hmpDocFindKey, true); // Ctrl+F inside the PDF frame
        } catch {}
    }
};
// Ctrl+F / Cmd+F inside a document viewer opens the find bar (visual-viewers/doc-find.mjs, loaded on first use). Anywhere else the browser's own find is left alone.
globalThis.hmpDocFindKey = e => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.isComposing || (e.code !== 'KeyF' && String(e.key).toLowerCase() !== 'f')) return;
    const s = hmpVisualSession, t = e.target;
    if (!s || s.kind !== 'document' || !s.container.isConnected || document.querySelector('dialog[open]:not(#playlist):not(.hmp-offline-banner)')) return;
    if (t?.closest && !t.closest('#hmp-docfind') && ((t.closest('input,textarea,select') && !t.closest('.hsg-kb')) || (t.isContentEditable && !t.closest('#hmp-visual-stage')))) return;
    e.preventDefault(); e.stopImmediatePropagation();
    import('./visual-viewers/doc-find.mjs?v=34b30e57').then(m => m.installDocFind().open(s)).catch(() => {});
};
document.addEventListener('keydown', globalThis.hmpDocFindKey, true);
document.addEventListener('keydown', e => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.isComposing || (e.code !== 'KeyP' && String(e.key).toLowerCase() !== 'p')) return;
    e.preventDefault(); // never let the browser print the whole app page
    if (document.querySelector('dialog[open]:not(#playlist):not(.hmp-offline-banner):not(#dlg-print)')) { globalThis.hmpPrint.note('Close the dialog first, then press Ctrl+P.'); return; } // another window is open
    e.stopImmediatePropagation(); if (!$('dlg-print')) globalThis.hmpPrint.open();
}, true);
$('file-print')?.addEventListener('click', () => { document.querySelectorAll('details.menu[open]').forEach(m => m.open = false); globalThis.hmpPrint.open(); });
document.querySelector('details.menu')?.addEventListener('toggle', () => { const b = $('file-print'); if (b) b.disabled = !globalThis.hmpPrint.active(); });
// ---- v120 R6 segmented media engine (hmp-v120-bridge.js). The proven whole-file path stays the default:
// the segmented engine is used only for large audio files (> HMP_SEG_LARGE) and as a rescue when the
// standard decoders (browser + bundled FFmpeg) cannot open a file (e.g. video > 512 MiB the browser cannot play).
const HMP_SEG_LARGE=64*1024*1024;
// Long but small files (a 2-hour 64 kbit mp3 is only ~58 MB yet ~2.5 GB decoded) also use the segmented engine: files whose
// header says they are longer than 30 minutes. hmpClockHint: duration known from the file header before any decoder opens it.
const hmpSegLong=new WeakSet();let hmpClockHint=null;
async function hmpLongHint(file){
 const h=hmpClockHint={file,dur:0,exact:false,scanned:false,scanning:false};if(typeof HMPLongInfo!=='object')return;
 try{const q=await HMPLongInfo.quick(file);if(hmpClockHint!==h||!q)return;h.dur=q.dur;h.exact=q.exact;
  if(q.dur>1800&&hmpSegAvailable())hmpSegLong.add(file);
  if(q.kind==='mp3'&&!q.exact&&hmpSegLikely(file)){h.scanning=true;HMPLongInfo.scanMp3(file,{first:q.first}).then(s=>{if(hmpClockHint===h&&s.duration>0){h.dur=s.duration;h.exact=h.scanned=true;}}).catch(()=>{}).finally(()=>{h.scanning=false;});}
 }catch{}
}
// Total shown in the transport clock: the engine's duration once it is open (marked ~ while a frame scan is still going to
// replace an estimate), the header's value before that, never 0:00.
function hmpClockTotal(){
 const h=hmpClockHint,d=player.song?.duration||0;
 if(h&&h.scanned&&h.dur>0&&(!d||Math.abs(h.dur-d)<=Math.max(2,d*.01)))return fmt(h.dur); // exact scan (the engine's own total must agree: both then use one time base)
 if(d>0)return (h&&h.scanning?'~':'')+fmt(d);
 if(h&&h.dur>0)return (h.exact?'':'~')+fmt(h.dur);
 return h?'…':fmt(0);
}
const hmpSegFailed=new WeakSet();let hmpSegDetaching=Promise.resolve();
let hmpSegProgressAt=0,hmpSegVideoWarned=false,hmpSegWasBuffering=false;
function hmpSegAvailable(){return typeof HMPV120SegmentBridge==='object'&&typeof HMPSegmentSource==='object'&&typeof HMPWindowEngine==='object'&&!!player?.synth?.ctx;}
// Opt-in (testing / power users): localStorage 'hmp.segmentedAlways'='1' sends every audio/video file to the segmented engine first.
function hmpSegForced(){if(hmpReverse())return true;try{return localStorage.getItem('hmp.segmentedAlways')==='1';}catch{return false;}}
// Prefetch/background hint: files the whole-file decoders must not read whole.
function hmpSegLikely(f){return !!f&&(f.size>HMP_SEG_LARGE||hmpSegLong.has(f));}
function hmpSegDetach(){hmpTapClose();if(typeof HMPV120SegmentBridge!=='object')return hmpSegDetaching;const prev=hmpSegDetaching,p=HMPV120SegmentBridge.detach().catch(e=>console.warn('Large-file engine cleanup:',e));hmpSegDetaching=Promise.all([prev,p]).then(()=>{});return hmpSegDetaching;}
addEventListener('pagehide',e=>{if(!e.persisted)hmpSegDetach();});
function hmpAttachLargeMedia(file,videoElement,onState,opt={}){
 const modelAPI={
  lyrics:(mono,opts)=>reverse_recording_js_1.transcribeLyrics(mono,opts),
  separate:async(left,right,{signal,onProgress}={})=>{
   if(hmpMR.job||hmpMR.detecting)throw Error('Another MR job is still running');
   const job=hmpMR.job={cancelled:false,segmented:true};
   const abort=()=>{if(hmpMR.job===job)hmpMRReset();};signal?.addEventListener('abort',abort,{once:true});
   try{signal?.throwIfAborted();await hmpMRInit(onProgress);signal?.throwIfAborted();
    return await hmpMRRequest('separate',{left,right},[left.buffer,right.buffer],onProgress);
   }finally{signal?.removeEventListener('abort',abort);if(hmpMR.job===job)hmpMR.job=null;}
  },
  cancelSeparation:()=>{if(hmpMR.job?.segmented)hmpMRReset();}
 };
 const effectAPI={createMediaEffects:require('./media-effects.js').createMediaEffects,eqBins:require('./media-eq.js').eqBins};
 return HMPV120SegmentBridge.attach({player,file,videoElement,onState,modelAPI,effectAPI,reuseVideo:!!opt.reuseVideo,initialTime:opt.initialTime??null,autoBackground:true,...(opt.ramBytes?{ramBytes:opt.ramBytes}:{}),...('diskBytes' in opt?{diskBytes:opt.diskBytes}:{}),parallelOptions:{gapPolicy:'strict',readAhead:true,...opt.par}});
}
// Large-file audio with more than 2 channels: the playback engine mixes to stereo, so the spectrogram gets its own full-channel
// decoder (same file, read around the playhead in blocks of 0.25 s: memory stays bounded by one block).
let hmpTap=null,hmpTapGen=0,hmpSegAna=null;const hmpTapSpec={session:null,gen:-1,worker:null,base:0,cursor:0,t:-1,busy:false,epoch:0};
function hmpSegChannels(seg){return seg.source.sourceChannels||seg.source.channels;}
function hmpTapOn(){return !!hmpTap&&!hmpTap.dead&&hmpTap.sm===player.segmentedMedia;}
function hmpTapClose(){hmpSegAnaStop();const t=hmpTap;hmpTap=null;if(t){t.dead=true;if(spectrum.waveSource===t.src)spectrum.setWaveSource(null);if(!t.borrowed)t.src.close();}}
async function hmpTapOpen(file,seg){
    const ch=hmpSegChannels(seg),rate=seg.source.sourceRate||seg.source.rate;
    if(seg.video||!rate)return;
    try{
        const borrowed=seg.source.rate===rate&&seg.source.channels===ch,src=borrowed?seg.source:await HMPSegmentSource.open(file,{rate,channels:ch,bits:32,pcmWorkers:1,ffmpegWorkers:1,readAhead:false,gapPolicy:'strict'});
        if(player.segmentedMedia!==seg){if(!borrowed)src.close();return;}
        hmpTapClose();hmpTap={sm:seg,src,rate,channels:ch,borrowed,dead:false,gen:++hmpTapGen};hmpTapSpec.session=null;spectrum.setWaveSource(src,false);
    }catch(e){console.warn('Spectrogram feed for '+file.name+' is not available:',e);}
}
// Playback already decodes whole pages into its own cache. Read the spectrogram's samples from there (RAM, then the disk cache) and
// only ask for a page that is still missing, so the same audio is never decoded twice. Returns copies: feed() hands them to a worker.
function hmpTapEnginePlanes(eng,from,len){
    const pi=Math.floor(from/eng.page),o=from-pi*eng.page,n=Math.min(len,eng.page-o),cut=p=>p.map(a=>a.slice(o,o+n)),ram=eng.ram.get(pi);
    if(ram)return Promise.resolve(cut(ram));
    return (eng.disk?.keys.has(pi)?eng.disk.get(pi,eng.channels):Promise.resolve(null)).then(p=>p||eng.getPage(pi,{priority:2})).then(cut);
}
// One 0.25 s block per animation frame, requested ahead of the playhead; restart on a seek or a new source (like the MIDI feed).
function hmpTapFrame(t){
    const tap=hmpTap,s=hmpTapSpec,rate=tap.rate,total=Math.ceil(tap.src.duration*rate);
    if(hmpSeekSpectrumPump(tap.src,t))return;
    const reverse=player.segmentedMedia?.engine.speed<0,from0=Math.max(0,Math.min(total,Math.floor((t-spectrum.span)*rate))),fine=spectrum.sampleDetail();
    if(s.session!==spectrum.session||!s.session||s.gen!==tap.gen||s.worker!==spectrum.worker||(!fine&&((!reverse&&t<s.t-.05)||Math.abs(t-s.t)>Math.max(.15,spectrum.span)||(!reverse&&t*rate-s.cursor>rate*spectrum.span)||(reverse&&from0<s.base-Math.max(1,rate*.5))))||s.wasFine&&!fine){
        const from=reverse?Math.max(0,from0-Math.ceil(rate*1.5)):from0;
        s.epoch++;s.busy=false;spectrum.start(rate,tap.channels,from/rate,1,s.gen!==tap.gen||!s.session);
        s.session=spectrum.session;s.gen=tap.gen;s.worker=spectrum.worker;s.base=s.cursor=from;}
    s.t=t;s.wasFine=fine;
    if(fine)return;
    const target=Math.min(total,Math.floor((t+.3)*rate));
    if(!s.busy&&s.cursor<target&&spectrum.worker&&spectrum.pending<2){
        const from=s.cursor,len=Math.min(Math.max(1,Math.floor(rate*.25)),Math.max(1,Math.floor(1048576/(tap.channels*4))),target-from),ep=s.epoch,w=spectrum.worker;s.busy=true;
        const eng=tap.borrowed&&player.segmentedMedia?.engine;
        (eng&&eng.page>0&&eng.rate===rate&&eng.channels===tap.channels?hmpTapEnginePlanes(eng,from,len):tap.src.decode(from,len)).then(planes=>{
            if(ep!==s.epoch||w!==spectrum.worker)return;
            const n=planes[0]?.length||0;if(!n)throw Error('no samples at '+from);
            spectrum.feed(planes,from-s.base);s.cursor=from+n;
        }).catch(e=>{if(e?.name==='AbortError')return;if(ep===s.epoch&&!tap.dead){tap.dead=true;console.warn('Spectrogram feed stopped:',e);}}).finally(()=>{if(ep===s.epoch)s.busy=false;});
    }
}
// Chords/key/BPM for huge audio: the windowed analysis (hmp-seg-chords.js) feeds the same overlay as every other audio file.
function hmpSegAnaStop(){if(hmpSegAna){hmpSegAna.job.cancel();hmpSegAna=null;}}
function hmpSegAnaJob(){
 const tap=hmpTap,sm=player.segmentedMedia;if(!tap||tap.dead||tap.sm!==sm||typeof HMPSegChords!=='object')return null;
 if(hmpSegAna&&hmpSegAna.tap===tap)return hmpSegAna.job;
 hmpSegAnaStop();const e=sm.engine,mark={tap};hmpSegAna=mark;
 mark.job=HMPSegChords.start({src:tap.src,rate:tap.rate,duration:tap.src.duration,workerSource:HMP_ANALYSIS_WORKER,getTime:()=>e.time,isPlaying:()=>e.playing,isBuffering:()=>e.playing&&!e.anchor,enabled:()=>$('audio-analysis').checked,alive:()=>hmpSegAna===mark&&!tap.dead&&player.segmentedMedia===sm});
 return mark.job;
}
function hmpTapDraw(t,T){hmpTapFrame(t);const job=$('audio-analysis').checked?hmpSegAnaJob():null;if(spectrum.draw(spectrum.sampleDetail()?t:T,hmpTap.rate,job?hmpAnalysisSig(job):'')&&job)hmpAudioAnalysisFrame(spectrum.Tv,job);}
function hmpSegState(s,token){if(token!==mediaGeneration)return;const now=performance.now();
 if(s.error){status('Playback paused: part of '+name+' could not be prepared ('+s.error+'). Seek or press Play to retry.');return;}
 if(s.videoError&&!hmpSegVideoWarned){hmpSegVideoWarned=true;console.warn('Large-file video picture:',s.videoError);status('The picture of '+name+' cannot be shown; the sound keeps playing.');return;}
 if(s.buffering){
  hmpSegWasBuffering=true;
  if(now-hmpSegProgressAt>800&&!hmpSegVideoWarned){hmpSegProgressAt=now;const eta=s.estimatedWindowRemainingSeconds;status('Preparing '+name+' …'+(Number.isFinite(eta)&&eta>1?' about '+Math.ceil(eta)+' s':''));}
 }else if(hmpSegWasBuffering){
  hmpSegWasBuffering=false;
  if(!hmpSegVideoWarned&&$('error').textContent.startsWith('Preparing '+name+' …'))status('Loaded: '+name+' — large-file mode');
 }}
function hmpSegInfo(){const sm=player.segmentedMedia,src=sm.source,e=sm.engine;return name+' · '+src.channels+' ch'+(src.sourceChannels&&src.sourceChannels!==src.channels?' (file '+src.sourceChannels+' ch)':'')+' · '+(src.sourceRate||src.rate)+' Hz'+(src.audioTracks?.length>1?' · '+src.audioTracks.length+' audio tracks':'')+' · large-file mode'+(e.playing&&!e.anchor?' · buffering':'');}
// Attempt chain for the segmented engine. Large files are never read whole and never refused outright.
function hmpSegPlan(isVideo){
 const lean={ramBytes:64*1024*1024,diskBytes:0,par:{pcmWorkers:1,ffmpegWorkers:1,videoWorkers:1,readAhead:false}};
 const p=[['standard',{}],['FFmpeg decoder',{par:{sourceKind:'ffmpeg'}}],['paged PCM decoder',{par:{sourceKind:'pcm'}}],
  ['reduced load + memory-only cache',lean],['reduced load + FFmpeg + memory-only cache',{...lean,par:{...lean.par,sourceKind:'ffmpeg'}}]];
 if(isVideo)p.push(['sound only (picture unavailable)',{...lean,par:{...lean.par,sourceKind:'ffmpeg'},audioOnly:true}]);
 return p;
}
// Returns true when the segmented engine now owns the file, 'cancelled' when a newer load won,
// false when the caller should continue with the standard whole-file path (never for large files:
// those throw a friendly Error naming what failed instead of being read whole).
async function hmpSegTry(file,isVideo,token,mode){
 const large=file.size>HMP_SEG_LARGE||hmpSegLong.has(file);
 if(!hmpSegAvailable()){if(large||hmpReverse())throw Error('“'+file.name+'” is too large to open whole, and the large-file player is not available in this browser page (its scripts did not load). Reload the page; if it persists, convert the file to a smaller one.');return false;}
 if(!large&&hmpSegFailed.has(file)&&!hmpReverse())return false;
 let why='';if(mode==='auto'){why=large?'large file':hmpSegForced()?'large-file engine':'';if(!why)return false;}
 const plan=large||mode==='rescue'?hmpSegPlan(isVideo):hmpSegPlan(isVideo).slice(0,2),fails=[];
 for(const [label,opt] of plan){
  if(hmpReverse()&&isVideo&&opt.audioOnly)continue;
  const controller=codecLoadAbort=new AbortController();conversionUI();
  try{status('Opening '+file.name+(why?' ('+why+')':'')+(fails.length?' — trying '+label:'')+' …');
   await hmpSegDetaching;await globalThis.hmpSegSw;if(token!==mediaGeneration)return 'cancelled';
   // Attach to the live context even before a user gesture. Play will resume it.
   ensureLiveAudioContext();
   const seg=await hmpAttachLargeMedia(file,isVideo&&!opt.audioOnly?$('video'):null,s=>hmpSegState(s,token),opt);
   if(token!==mediaGeneration||controller.signal.aborted)return 'cancelled';
   // The same source-time clock is used for large video as for large audio.
   // VideoSync follows engine.time, so this keeps decoded picture and stretched
   // audio on the same variable-speed timeline.
   seg.engine.makeAutomationClock = () => audioPlaybackClock(file, seg.engine.duration, seg.engine.speed, seg.engine.pitch);
   hmpSegProgressAt=0;hmpSegVideoWarned=hmpSegWasBuffering=false;rawSong=original=null;lyrics=[];name=file.name;
   $('seek').max=seg.source.duration||1;spectrum.reset();spectrum.channels=hmpSegChannels(seg);hmpTapOpen(file,seg);
   status('Loaded: '+name+' — '+(seg.video?'Video, ':'')+hmpSegChannels(seg)+' channels (large-file mode)'+(fails.length?' ['+label+']':''));
   if(fails.length)console.warn('Large-file engine opened '+file.name+' after retry ('+label+'):',fails.join(' | '));
   (0, recent_js_1.rememberFile)(file).then(refreshRecent).catch(()=>{});return true;
  }catch(e){
   if(token!==mediaGeneration)return 'cancelled';
   fails.push(label+': '+String(e?.message||e).slice(0,140));hmpSegDetach();
  }finally{if(codecLoadAbort===controller)codecLoadAbort=null;conversionUI();}
 }
 console.warn('Large-file engine could not open '+file.name+'.',fails);
 if(large)throw Error('“'+file.name+'” could not be opened. It is too large to be loaded whole, so only the large-file player was tried and every attempt failed — '+fails.join('; ')+'. Converting it to WAV, FLAC or MP3 may help.');
 if(hmpReverse())throw Error("Reverse playback could not open this file with the bounded decoder: "+fails.join("; "));hmpSegFailed.add(file);return false;
}
// Promote native video to the bounded audio clock without load()/clearVideo(),
// keeping its object URL, DOM element, transform, and last decoded picture.
async function hmpPromoteVideo(file,sourceTime,oldSpeed,oldMagnitude){
 const v=player.video,token=mediaGeneration,song=player.song,silent=player.videoSilent,muted=v.muted;
 const hold=hmpVideoPromoting={video:v,token};
 const current=()=>token===mediaGeneration&&hmpVideoPromoting===hold;
 try{
  await hmpSegDetaching;await globalThis.hmpSegSw;
  if(!current())throw new DOMException('Cancelled','AbortError');
  ensureLiveAudioContext();
  const seg=await hmpAttachLargeMedia(file,v,s=>hmpSegState(s,token),{reuseVideo:true,initialTime:sourceTime===0?null:sourceTime});
  if(!current())throw new DOMException('Cancelled','AbortError');
  if(!seg.video)throw Error('Reverse video requires a video stream.');
  seg.engine.makeAutomationClock=()=>audioPlaybackClock(file,seg.engine.duration,seg.engine.speed,seg.engine.pitch);
  $('seek').max=seg.engine.duration||1;v.hidden=false;conversionUI();
 }catch(e){
  if(!current())throw new DOMException('Cancelled','AbortError');
  if(current()){
   await hmpSegDetach();
   if(current()){
    player.song=song;player.video=v;player.videoSilent=silent;player.signedSpeed=oldSpeed;player.speed=oldMagnitude;player.pos=sourceTime;v.muted=muted;v.hidden=false;
    HMPNativeVideoSpeed.setRate(v,Math.abs(oldSpeed)||1);
    if(Math.abs(v.currentTime-sourceTime)>.001)v.currentTime=sourceTime;
   }
  }
  throw e;
 }finally{if(hmpVideoPromoting===hold)hmpVideoPromoting=null;}
}
async function hmpSegMR(){
 const sm=player.segmentedMedia,ai=sm?.ai;if(!ai)return;
 const item=playlist.items.find(x=>x.id===playlist.current),base=(item?.file.name||name||'audio').replace(/\.[^.]+$/,'');
 const dlg=$('mr-dialog'),bar=$('mr-progress'),st=$('mr-status'),dl=$('mr-downloads');if(!dlg.open)dlg.show();
 if(hmpMR.job||ai.busy){st.textContent='MR making is already running…';return;}
 for(const u of hmpMR.urls)URL.revokeObjectURL(u);hmpMR.urls=[];dl.replaceChildren();bar.value=0;$('mr-cancel').disabled=false;
 const prog=(p,t)=>{if(player.segmentedMedia===sm){bar.value=p;if(t)st.textContent=t;}};
 try{prog(0,'Preparing the part around the cursor…');const r=await ai.run('separate',sm.engine.time,{onProgress:prog});
  const span=fmt(r.start).replace(/:/g,'.')+'-'+fmt(r.end).replace(/:/g,'.');prog(1,'Encoding WAV…');
  for(const [label,data] of [['MR',r.mr],['vocals',r.vocals]]){const blob=hmpWav16(data,r.rate),a=document.createElement('a'),u=URL.createObjectURL(blob);hmpMR.urls.push(u);
   a.href=u;a.download=base+' '+span+' ('+label+').wav';a.textContent='Download '+a.download+' — '+hmpFormatSize(blob.size);a.style.display='block';dl.append(a);}
  st.textContent='Done: '+fmt(r.start)+' – '+fmt(r.end)+' of '+base+'. This file is very large, so only the part around the playback cursor was processed; move the cursor and click again for another part.';}
 catch(e){st.textContent=e.name==='AbortError'||/cancel/i.test(e.message)?'Cancelled.':/outside/i.test(e.message)?'Please wait until playback around the cursor is ready, then try again.':'MR making failed: '+e.message;}
 finally{$('mr-cancel').disabled=true;}
}
function cancelMediaLoad() { hmpClockHint=null;hmpSeekDispose();hmpVideoPromoting=null; hmpSegDetach(); hmpCloseVisual(); codecLoadAbort?.abort();codecLoadAbort=null;cancelBackground(); invalidateAudioPrefetch(); clearVocal(); clearMetadata(); (0, mev_cache_js_1.releasePackedMev)(original); sheet.close(); $('mev-warning').hidden = true; ++mediaGeneration; spectrum.reset(); loadClient?.close(); loadClient = null; visualClient?.close(); visualClient = null; visualPending = false; visualTimeline.reset(); activeConversion?.controller.abort(); player.pause(); player.invalidatePCM(); clearVideo(); player.song?.mevClient?.close(); player.song = null; hmpRetireAudio(player.audioBuffer); hmpBgHoldUntil=performance.now()+2500; player.audioBuffer = null; player.pcm = null; player.pos = 0; rawSong = original = null; lyrics = []; externalLyrics = null; vocalSubtitleFile=null; loadedEntry = null; $('load-progress').hidden = true; conversionUI(); }
async function load(file) { hmpLoadName = file.name; { const rt = hmpRouteExt(file); if (rt.kind === 'unknown' || ((rt.kind === 'document' || rt.kind === 'image' || rt.kind === 'cad') && typeof globalThis.hmpVisualViewers?.get(rt.ext) !== 'function')) { const fe = hmpFriendlyError(hmpRouteMessage(rt.kind === 'unknown' ? { kind: 'unsupported', ext: rt.ext, file, reason: rt.reason } : { kind: rt.kind, missing: true, feature: hmpFeatureName(rt.kind), file }, file)); error(fe); throw fe; } } const mountVisual = hmpVisualMountFor(file); const isMedia = mountVisual || /\.midi?$/i.test(file.name) || (0, playlist_js_1.isVideoFile)(file) || (0, media_view_js_1.isAudioFile)(file); if (isMedia)
    cancelMediaLoad(); const token = mediaGeneration; activeConversion?.controller.abort(); status('Loading ' + file.name + ' …'); try {
    if (mountVisual) {
        name = '';
        if (!await hmpOpenVisual(file, mountVisual) || token !== mediaGeneration) return false;
        name = file.name;
        status('Loaded: ' + name);
        (0, recent_js_1.rememberFile)(file).then(refreshRecent).catch(() => { });
    }
    else if (/\.sf2$/i.test(file.name)) {
        const f = new sf2_js_1.SoundFont(await file.arrayBuffer());
        player.change(() => { synth.font = f; font = file.name; });
        $('sfname').textContent = font;
        status('Soundfont loaded: ' + font);
    }
    else if (/\.midi?$/i.test(file.name)) {
        player.pause();
        visualClient?.close();
        visualClient = null;
        visualPending = false;
        visualTimeline.reset();
        loadClient?.close();
        const client = loadClient = new mev_client_js_1.MevClient(makeWorker("large-midi-worker.js"));
        conversionUI();
        const bar = $('load-progress');
        bar.hidden = false;
        bar.value = 0;
        try {
            const wasm = await (await embeddedFetch("wasm/core.wasm")).arrayBuffer();
            let warm=hmpPrepared.get(file)?.scan;const needMev=!!(player.realtimeMode||player.output);if(!warm||needMev&&!warm.packed){const s=await hmpSmallGet(file).catch(()=>({}));if(token!==mediaGeneration)return false;if(s.midiScan){const p=needMev?await hmpMevGet(file):null;if(token!==mediaGeneration)return false;if(p)warm={result:s.midiScan,packed:p};else if(!warm)warm={result:s.midiScan};}} const { result, packed } = warm && (!(player.realtimeMode || player.output)||warm.packed) ? warm : await client.request('scan', { file, wasm, rate: mev_cache_js_1.MEV_CLOCK, prepareMev: !!(player.realtimeMode || player.output) }, p => { bar.value = p.progress * 100; status(`MIDI loading ${bar.value.toFixed(1)}% · ${p.notes.toLocaleString()} notes`); });
            if (loadClient !== client || token !== mediaGeneration)
                return false;
            const song = { ...result, file, streaming: true, notes: [], events: [], visualRuns: [], reverse: hmpReverse() }; if (result.approximate) { song.onsetBins = null; song.onsetFailed = true; status('Very large file: opened quickly. Its length and note count are estimates.'); }
            if(packed)(0, mev_cache_js_1.primePackedMev)(song, packed);hmpRememberScan(file,result,packed);hmpAttachSeekIndex(song,file,result,wasm,()=>original===song&&token===mediaGeneration);
            rawSong = null;
            original = song;
            player.load(song);
            lyrics = result.lyrics;
            name = file.name;
            visualClient = new mev_client_js_1.MevClient(makeWorker("large-midi-worker.js"));
            const vc = visualClient;
            visualPending = true;
            try {
                await vc.request('visualInit', { file, wasm, rate: mev_cache_js_1.MEV_CLOCK });
                if (token !== mediaGeneration)
                    return false;
                const revision = visualTimeline.observe(0, `${view.mirror}:${!!song.reverse}`);
                const initialRequest=song.reverse?visualTimeline.request(0,false):visualTimeline.aheadRequest(0,player.speed,song.duration,true);
                const { result: initial } = await vc.request('visual', { ...initialRequest, mirror: view.mirror, reverse: !!song.reverse, duration: song.duration, noteCount: song.noteCount });
                if (vc === visualClient && revision === visualTimeline.revision) {
                    visualTimeline.accept(initial, 0);
                    visualTimeline.lastRequest = 0;
                    song.visualTimeline = visualTimeline;
                }
            }
            finally {
                if (vc === visualClient)
                    visualPending = false;
            }
            if (token !== mediaGeneration)
                return false;
            showSong();
            if (sheetModeSelected()) prepareSheet(song).catch(e => { if (token === mediaGeneration)
                error(e); });
            hmpMidiChordJob(song);
            if (!player.output)
                initFont.then(() => { if (token !== mediaGeneration || player.song !== song || player.output || !synth.font)
                    return; if (!player.pcmJob && !activeConversion)
                    player.prepareProgressivePCM(song, { speculative: true }).initPromise.catch(e => { if (token === mediaGeneration && e.name !== 'AbortError')
                        error(e); }); }).catch(error);
            if (token !== mediaGeneration)
                return false;
            status('Loaded: ' + name + (sheetModeSelected() && !sheetReady(song) ? ' — preparing score and audio' : ' — preparing audio'));
        }
        finally {
            client.close();
            if (loadClient === client)
                loadClient = null;
            if (token === mediaGeneration && !sheet.pending)
                bar.hidden = true;
            conversionUI();
        }
        (0, recent_js_1.rememberFile)(file).then(refreshRecent).catch(() => { });
    }
    else if ((0, playlist_js_1.isVideoFile)(file)) {
        // A verified silent MP4 can use bounded native reverse seeks without FFmpeg or an audio clock.
        const nativeSilentReverse=hmpReverse()&&await HMPNativeVideoSpeed.silentMP4(file);
        if(token!==mediaGeneration)return false;
        if(!nativeSilentReverse&&(hmpSegForced()||hmpSegLikely(file))){const sg=await hmpSegTry(file,true,token,'auto');if(sg)return sg===true;}
        const v = $('video');
        videoURL = URL.createObjectURL(file);
        const controller = videoLoadAbort = new AbortController();conversionUI();
        try{if(hmpForcedCodecs.get(file)==='video')throw Error('Manual codec conversion');await readVideoMetadata(v,videoURL,controller.signal);}
        catch(e){if(e.name==='AbortError')throw e;controller.signal.throwIfAborted();
            // A large native-silent reverse candidate must not fall back to a whole-file conversion.
            if(nativeSilentReverse&&hmpSegLikely(file)){
                URL.revokeObjectURL(videoURL);videoURL=null;if(videoLoadAbort===controller)videoLoadAbort=null;clearVideo();
                const sg=await hmpSegTry(file,true,token,'rescue');if(sg)return sg===true;throw e;
            }
            let converted;try{converted=await decodeFallback(file,true,controller.signal);}
            catch(videoError){if(videoError.name==='AbortError')throw videoError;controller.signal.throwIfAborted();
                // An Ogg file whose stream headers name a picture codec (Theora/VP8) IS a video: a slow or failed decoder start must not turn it into "audio" at once. Try the decoder once more; if the picture still cannot be shown, the sound alone is better than nothing.
                if(await hmpOggHasVideo(file)){try{converted=await decodeFallback(file,true,controller.signal);}catch(again){if(again.name==='AbortError')throw again;controller.signal.throwIfAborted();}}
                if(!converted){
                // No usable video stream: open the same file as audio through FFmpeg.
                URL.revokeObjectURL(videoURL);videoURL=null;if(videoLoadAbort===controller)videoLoadAbort=null;clearVideo();{const sg=await hmpSegTry(file,true,token,'rescue');if(sg)return sg===true;}hmpForcedCodecs.set(file,'audio');return load(file);}}
            controller.signal.throwIfAborted();URL.revokeObjectURL(videoURL);videoURL=URL.createObjectURL(converted);
            await readVideoMetadata(v,videoURL,controller.signal);
        }
        if (token !== mediaGeneration)
            return false;
        if (!Number.isFinite(v.duration))
            throw Error('Unsupported video duration');
        const silent=nativeSilentReverse||await HMPNativeVideoSpeed.silentMP4(file,controller.signal);
        if(token!==mediaGeneration||controller.signal.aborted)return false;
        player.load({ duration: v.duration, notes: [], events: [], tracks: 0 });
        player.video = v;
        player.videoSilent = silent;
        videoLoadAbort=null;
        v.muted=false;
        HMPNativeVideoSpeed.setRate(v,Math.abs(player.signedSpeed)||1);
        if(silent&&hmpReverse()){player.pos=v.duration;v.currentTime=player.pos;}
        v.volume = player.videoSource ? 1 : Math.max(0, Math.min(1, synth.master.gain.value));
        v.hidden = false;
        name = file.name;
        $('seek').max = v.duration || 1;
        conversionUI();
        status('Loaded: ' + name + ' — Video');
        (0, recent_js_1.rememberFile)(file).then(refreshRecent).catch(() => { });
    }
    else if ((0, media_view_js_1.isAudioFile)(file)) {
        player.pause();
        await hmpLongHint(file);if(token!==mediaGeneration)return false;
        {const sg=await hmpSegTry(file,false,token,'auto');if(sg)return sg===true;}
        const controller=codecLoadAbort=new AbortController();conversionUI();let audio;try{audio=(!hmpForcedCodecs.has(file)&&hmpPrepared.get(file)?.audio)||await decodeMediaAudio(file,controller.signal);}catch(legacyError){if(legacyError.name==='AbortError'||token!==mediaGeneration)throw legacyError;if(codecLoadAbort===controller)codecLoadAbort=null;const sg=await hmpSegTry(file,false,token,'rescue');if(sg)return sg===true;throw legacyError;}finally{if(codecLoadAbort===controller)codecLoadAbort=null;conversionUI();}
        if (token !== mediaGeneration)
            return false;
        player.load({ duration: audio.duration, notes: [], events: [], tracks: audio.numberOfChannels });
        player.audioBuffer = audio;hmpAudioFiles.set(audio,file);hmpSeedAnalysis(audio,file);
        rawSong = original = null;
        lyrics = [];
        name = file.name;
        $('seek').max = audio.duration || 1;
        spectrum.reset();
        spectrum.channels = hmpChannelCount(audio);
        conversionUI();
        status('Loaded: ' + name + ' — ' + hmpChannelCount(audio) + ' channels');
        (0, recent_js_1.rememberFile)(file).then(refreshRecent).catch(() => { });
    }
    else
        throw Error('Unsupported file: ' + file.name);
}
catch (e) {
    if (token !== mediaGeneration || e.name === 'AbortError')
        return false;
    if ((0, playlist_js_1.isVideoFile)(file))
        clearVideo();
    if (!e.hmpFriendly && hmpFriendlyMessage(e) !== String(e?.message || e)) e = hmpFriendlyError(hmpFriendlyMessage(e), e);
    error(e);
    throw e;
} return true; }
function renderPlaylist() { const list = $('playlistitems'); list.replaceChildren(); for (const [i, item] of playlist.items.entries()) { if (item.internal) continue;
    const row = document.createElement('li');
    const label = document.createElement('span');
    label.textContent = `${i + 1}. ${(0, playlist_js_1.playlistDisplayName)(item)}`;const prep=document.createElement('small');prep.className='playlist-prep-status';const state=hmpPrepared.get(item.file)?.state;prep.textContent=state?' · '+state:'';label.append(prep);
    if (item.subtitle) {
        const sub = document.createElement('small');
        sub.className = 'playlist-subtitle';
        sub.textContent = ' ↳ ' + item.subtitle.name;
        label.append(sub);
    }
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'playlist-remove';
    remove.textContent = '×';
    remove.title = 'Remove ' + (0, playlist_js_1.playlistDisplayName)(item);
    remove.setAttribute('aria-label', remove.title);
    remove.draggable = false;
    remove.onpointerdown = e => e.stopPropagation();
    remove.ondblclick = e => e.stopPropagation();
    remove.onkeydown = e => e.stopPropagation();
    remove.onclick = e => { e.stopPropagation(); run(async () => { if (item.id === playlist.current && playlist.items.length > 1 && !await hmpExitEditingModes()) return; invalidateAudioPrefetch(); const removed = playlist.remove(item.id); if (!removed)
        return; if (selectedEntry === item.id)
        selectedEntry = removed.next?.id ?? null; renderPlaylist(); if (removed.wasCurrent) {
        const was = player.playing || player.starting || !!player.liveStream;
        if (removed.timedNeighbor)
            await playEntry(removed.timedNeighbor.id, was);
        else {
            cancelMediaLoad();
            name = '';
            $('seek').max = 1;
            status('Ready');
        }
    } }); };
    row.append(label, remove);
    row.dataset.id = item.id;
    row.draggable = true;
    row.tabIndex = 0;
    row.classList.toggle('current', item.id === playlist.current);
    row.classList.toggle('selected', item.id === selectedEntry);
    row.onclick = () => { selectedEntry = item.id; for (const el of list.children)
        el.classList.toggle('selected', +el.dataset.id === selectedEntry); };
    row.ondblclick = () => run(async () => { if (!await hmpExitEditingModes()) return; await playEntry(item.id, true); });
    row.onkeydown = e => { if (e.key === 'Enter') {
        e.preventDefault();
        run(async () => { if (!await hmpExitEditingModes()) return; await playEntry(item.id, true); });
    } };
    row.ondragstart = e => { e.dataTransfer.setData('text/plain', String(item.id)); e.dataTransfer.effectAllowed = 'move'; };
    row.ondragover = e => { if (e.dataTransfer.types.includes('Files'))
        return; e.preventDefault(); e.stopPropagation(); row.classList.add('drop'); };
    row.ondragleave = () => row.classList.remove('drop');
    row.ondrop = e => { if (e.dataTransfer.files.length)
        return; e.preventDefault(); e.stopPropagation(); const id = +e.dataTransfer.getData('text/plain'), r = row.getBoundingClientRect(); invalidateAudioPrefetch(); playlist.move(id, item.id, e.clientY > r.top + r.height / 2); selectedEntry = id; renderPlaylist(); };
    list.append(row);
} $('playlistplay').disabled = !playlist.items.length; hmpSubEditRefresh(); }
async function applySubtitle(item) { const token = mediaGeneration, file = item.subtitle; if(vocalSubtitleFile===file&&externalLyrics!==null)return; try {
    const rows = file ? await (0, subtitles_js_1.readSubtitle)(file) : null;
    if (token === mediaGeneration && playlist.current === item.id && item.subtitle === file)
        if (externalLyrics !== rows) {
            const song=player.song;
            const resume=hmpQuickVocalAvailable()&&$('vocal-enabled').checked&&(player.playing||player.starting);
            if(resume)player.pause();
            clearVocal();
            externalLyrics = rows; vocalSubtitleFile=file;
            if(resume){
                const generation=player.generation;
                void run(()=>{
                    if(player.song===song&&player.generation===generation&&$('vocal-enabled').checked)
                        return player.play();
                });
            }
        }
}
catch (e) {
    if (token === mediaGeneration && playlist.current === item.id) {
        externalLyrics = null;
        error(e);
    }
} }

function hmpShiftSubtitleText(text,ext,d){
 const p2=n=>String(n).padStart(2,'0'),p3=n=>String(n).padStart(3,'0');
 const ms=v=>Math.max(0,Math.round(v*1000));
 const hms=(t,sep,digits)=>{const m=ms(t),h=Math.floor(m/3600000),mi=Math.floor(m/60000)%60,se=Math.floor(m/1000)%60,f=m%1000;return [h,p2(mi),p2(se)].join(':').replace(/^(\d+)/,x=>digits==='ass'?String(h):p2(h))+sep+(digits==='ass'?p2(Math.floor(f/10)):p3(f));};
 if(ext==='lrc')return text.replace(/([\[<])(\d+):(\d+(?:\.\d+)?)([\]>])/g,(all,a,m,sec,b)=>{const t=ms(+m*60+ +sec+d)/1000;const mm=Math.floor(t/60),ss=t-mm*60;return a+p2(mm)+':'+(ss<10?'0':'')+ss.toFixed(2)+b;});
 if(ext==='srt')return text.replace(/(\d+):(\d{2}):(\d{2})[,.](\d{1,3})/g,(all,h,m,sec,f)=>hms(+h*3600+ +m*60+ +sec+ +('0.'+f.padEnd(3,'0'))+d,',',3));
 if(ext==='vtt')return text.split('\n').map(l=>l.includes('-->')?l.replace(/(?:(\d+):)?(\d{2}):(\d{2})\.(\d{3})/g,(all,h,m,sec,f)=>hms((+h||0)*3600+ +m*60+ +sec+ +f/1000+d,'.',3)):l).join('\n');
 if(ext==='smi'||ext==='sami')return text.replace(/(<sync\b[^>]*?\b(?:start|end)\s*=\s*["']?)(\d+)/gi,(all,a,v)=>a+ms(+v/1000+d));
 if(ext==='ass'||ext==='ssa')return text.split('\n').map(l=>{if(!/^\s*Dialogue\s*:/i.test(l))return l;let n=0;return l.replace(/(\d+):(\d{2}):(\d{2})\.(\d{2})/g,(all,h,m,sec,c)=>n++<2?hms(+h*3600+ +m*60+ +sec+ +c/100+d,'.','ass'):all);}).join('\n');
 throw Error('Unsupported subtitle format: .'+ext);
}
function hmpCurrentSubtitleItem(){const item=playlist.items.find(x=>x.id===playlist.current);return item?.subtitle?item:null;}
// Original encoding, BOM and line endings are kept when a subtitle is rewritten.
function hmpSniffSubtitle(a){if(a[0]===0xEF&&a[1]===0xBB&&a[2]===0xBF)return {enc:'utf-8',bom:3};if(a[0]===0xFF&&a[1]===0xFE)return {enc:'utf-16le',bom:2};if(a[0]===0xFE&&a[1]===0xFF)return {enc:'utf-16be',bom:2};try{new TextDecoder('utf-8',{fatal:true}).decode(a);return {enc:'utf-8',bom:0};}catch{return {enc:'euc-kr',bom:0};}}
let hmpCp949=null;
function hmpEncodeText(text,enc){
 if(enc==='utf-8')return new TextEncoder().encode(text);
 if(enc==='utf-16le'||enc==='utf-16be'){const le=enc==='utf-16le',o=new Uint8Array(text.length*2);for(let i=0;i<text.length;i++){const c=text.charCodeAt(i);o[2*i+(le?0:1)]=c&255;o[2*i+(le?1:0)]=c>>8;}return o;}
 if(enc!=='euc-kr')return null;
 if(!hmpCp949){hmpCp949=new Map();const dec=new TextDecoder('euc-kr'),p=new Uint8Array(2);for(let l=0x81;l<=0xFE;l++)for(let t=0x41;t<=0xFE;t++){p[0]=l;p[1]=t;const s=dec.decode(p);if(s.length===1&&s!=='�'&&!hmpCp949.has(s))hmpCp949.set(s,l<<8|t);}}
 const o=[];for(const ch of text){const c=ch.codePointAt(0);if(c<0x80){o.push(c);continue;}const v=hmpCp949.get(ch);if(v===undefined)return null;o.push(v>>8,v&255);}return Uint8Array.from(o);
}
// Same format as the original; null when the text cannot be stored in the original charset.
function hmpEncodeSubtitle(text,info,orig){const body=hmpEncodeText(text,info.enc);if(!body)return null;try{if(new TextDecoder(info.enc,{ignoreBOM:true}).decode(body)!==text)return null;}catch{return null;}const out=new Uint8Array(info.bom+body.length);out.set(orig.subarray(0,info.bom));out.set(body,info.bom);return out;}
function hmpDownloadBytes(bytes,name){hmpDownloadBlob(new Blob([bytes],{type:'application/octet-stream'}),name);}
function hmpSubNote(m){status(m);const n=$('subtitle-offset-note');n.textContent=m;n.hidden=!m;}
async function hmpEnsureWrite(h,name){const o={mode:'readwrite'};try{if(typeof h.queryPermission==='function'&&await h.queryPermission(o)==='granted')return true;if(typeof h.requestPermission!=='function')return true;hmpSubNote('To save the new timing into "'+name+'", your browser will now ask for permission to change that file.');return await h.requestPermission(o)==='granted';}catch(e){console.warn('Write permission failed',e);return false;}}
async function hmpWriteHandle(h,bytes){if(!hmpSubExt.test(h?.name||''))throw Error('Only subtitle files can be changed');const w=await h.createWritable();try{await w.write(bytes);await w.close();}catch(e){try{await w.abort();}catch{}throw e;}}
// {h} = write here, {denied:true} = no permission, {cancel:true} = user cancelled, {} = no file access (download instead).
async function hmpWritableHandle(file){
 let h=hmpSubHandles.get(file)||null;
 if(!h&&typeof globalThis.showOpenFilePicker==='function'){h=await hmpStoredHandle(file);if(h){if(!await hmpEnsureWrite(h,file.name))return {denied:true};try{const cur=await h.getFile();if(cur.size!==file.size||cur.lastModified!==file.lastModified)h=null;}catch{h=null;}if(h){hmpSubHandles.set(file,h);return {h};}}}
 if(h)return await hmpEnsureWrite(h,file.name)?{h}:{denied:true};
 if(!hmpFsBroken&&typeof globalThis.showSaveFilePicker==='function'){const ext=file.name.split('.').pop();hmpSubNote('Choose where to save — pick the original "'+file.name+'" to replace it.');try{const s=await globalThis.showSaveFilePicker({id:'hmp-subtitle',suggestedName:file.name,types:[{description:'Subtitle',accept:{'text/plain':['.'+ext]}}]});return hmpSubExt.test(s?.name||'')?{h:s}:{denied:true};}catch(e){if(e?.name==='AbortError')return {cancel:true};console.warn('Save picker unavailable',e);}}
 return {};
}
let hmpSubUndo=null;
function hmpClearSubtitleUndo(){hmpSubUndo=null;const b=$('subtitle-offset-undo');if(b)b.hidden=true;}
function hmpSwapSubtitle(from,to){for(const x of playlist.items)if(x.subtitle===from)x.subtitle=to;for(const [k,v] of playlist.subtitles)if(v===from)playlist.subtitles.set(k,to);vocalSubtitleFile=null;}

// Shared subtitle editor. Pending subtitles use the stage; attached subtitles use a modal.
// Drafts are keyed by the actual File, not just its name, to avoid changing another file.
const hmpSubEditDrafts=new WeakMap();
let hmpSubEditPending=new Set(), hmpSubEditMainFile=null, hmpSubEditPopupFile=null;
const hmpSubEditExt=f=>f.name.split('.').pop().toLowerCase();
const hmpSubEditRegistered=f=>[...playlist.subtitles.values()].includes(f)||playlist.items.some(x=>x.subtitle===f);
function hmpSubEditPendingFiles(){
    const mapped=new Set(playlist.items.map(x=>x.subtitle));
    return [...new Set(playlist.subtitles.values())].filter(f=>!mapped.has(f));
}
function hmpSubEditOutputExt(file){
    const e=hmpSubEditExt(file);
    return e==='ass'||e==='ssa'?'srt':e;
}
function hmpSubEditHasEnd(file){return ['srt','vtt','ass','ssa'].includes(hmpSubEditExt(file));}
async function hmpSubEditDraft(file){
    if(!hmpSubEditDrafts.has(file)){
        const task=(async()=>{
            const orig=new Uint8Array(await file.arrayBuffer()), info=hmpSniffSubtitle(orig);
            const text=new TextDecoder(info.enc,{ignoreBOM:true}).decode(orig.subarray(info.bom));
            const parsed=subtitles_js_1.parseSubtitle(text,file.name);
            return {orig,info,text,rows:parsed.map(r=>({time:String(r.time),end:r.end==null?'':String(r.end),text:r.text})),dirty:false};
        })();
        hmpSubEditDrafts.set(file,task);
        task.catch(()=>{if(hmpSubEditDrafts.get(file)===task)hmpSubEditDrafts.delete(file);});
    }
    return hmpSubEditDrafts.get(file);
}
// Delta-based history: one File draft, at most 200 edit operations, no table snapshots.
const HMP_SUB_HISTORY_LIMIT=200;
function hmpSubHistory(d){
    return d.history??(d.history={undo:[],redo:[],state:0,saved:0,serial:0,group:null});
}
function hmpSubHistoryDirty(d){const h=hmpSubHistory(d);d.dirty=h.state!==h.saved;}
function hmpSubHistoryBreak(d){hmpSubHistory(d).group=null;}
function hmpSubHistorySave(d){const h=hmpSubHistory(d);h.group=null;h.saved=h.state;hmpSubHistoryDirty(d);}
function hmpSubHistoryRecord(d,op,group=null,now=performance.now()){
    const h=hmpSubHistory(d),last=h.undo.at(-1);
    h.redo.length=0;
    if(group&&h.group===group&&last?.kind==='edit'&&op.kind==='edit'&&last.index===op.index&&last.key===op.key&&now-last.at<=750&&h.state!==h.saved){
        last.after=op.after;last.at=now;
        if(last.before===last.after){h.undo.pop();h.state=last.from;h.group=null;}
        // Keep the state identifier unique until another operation branches from it.
    }else{
        op.from=h.state;op.to=++h.serial;op.at=now;
        h.undo.push(op);h.state=op.to;
        if(h.undo.length>HMP_SUB_HISTORY_LIMIT)h.undo.shift();
        h.group=group;
    }
    hmpSubHistoryDirty(d);
}
function hmpSubHistoryEdit(d,index,key,value,group=null,now=performance.now()){
    const row=d.rows[index];if(!row||!['time','end','text'].includes(key))return false;
    const before=row[key],after=String(value);if(before===after)return false;
    row[key]=after;hmpSubHistoryRecord(d,{kind:'edit',index,key,before,after},group,now);return true;
}
function hmpSubHistoryInsert(d,index,row){
    if(!Number.isInteger(index)||index<0||index>d.rows.length)return false;
    d.rows.splice(index,0,{...row});hmpSubHistoryRecord(d,{kind:'insert',index,row:{...row}});return true;
}
function hmpSubHistoryDelete(d,index){
    if(!Number.isInteger(index)||index<0||index>=d.rows.length)return false;
    const [row]=d.rows.splice(index,1);hmpSubHistoryRecord(d,{kind:'delete',index,row:{...row}});return true;
}
function hmpSubHistoryStep(d,redo=false){
    const h=hmpSubHistory(d),src=redo?h.redo:h.undo,dst=redo?h.undo:h.redo;
    h.group=null;const op=src.pop();if(!op)return null;
    if(op.kind==='edit')d.rows[op.index][op.key]=redo?op.after:op.before;
    else if((op.kind==='insert')===redo)d.rows.splice(op.index,0,{...op.row});
    else d.rows.splice(op.index,1);
    h.state=redo?op.to:op.from;dst.push(op);hmpSubHistoryDirty(d);return op;
}
function hmpSubHistoryShortcut(e){
    if(e.isComposing||e.altKey||!(e.ctrlKey||e.metaKey))return null;
    const key=String(e.key||'').toLowerCase();
    return key==='z'?(e.shiftKey?'redo':'undo'):key==='y'&&!e.shiftKey?'redo':null;
}
function hmpSubEditNum(v){
    if(String(v).trim()==='')return NaN;
    return Number(v);
}
function hmpSubEditInsert(d,i,hasEnd){
    const rows=d.rows, a=rows[i-1], b=rows[i];
    const at=hmpSubEditNum(a?.time??''), bt=hmpSubEditNum(b?.time??'');
    const start=Number.isFinite(at)&&Number.isFinite(bt)?Math.max(0,(at+bt)/2):Number.isFinite(at)?Math.max(at+2,hasEnd?(hmpSubEditNum(a?.end??'')||0):0):Number.isFinite(bt)?Math.max(0,bt-2):0;
    const end=Number.isFinite(bt)?Math.max(start,Math.min(start+2,bt)):start+2;
    hmpSubHistoryInsert(d,i,{time:String(Math.round(start*1000)/1000),end:hasEnd?String(Math.round(end*1000)/1000):'',text:''});
}
function hmpSubEditSerialize(d,file){
    const ext=hmpSubEditOutputExt(file), hasEnd=hmpSubEditHasEnd(file);
    const rows=d.rows.map((r,i)=>{
        const time=hmpSubEditNum(r.time), end=hasEnd?hmpSubEditNum(r.end):undefined, text=String(r.text);
        if(!Number.isFinite(time)||time<0||!Number.isSafeInteger(Math.round(time*1000)))throw Error('Row '+(i+1)+': invalid start time.');
        if(hasEnd&&(!Number.isFinite(end)||end<time||!Number.isSafeInteger(Math.round(end*1000))))throw Error('Row '+(i+1)+': end must be at or after start.');
        if(ext==='lrc'&&(/[\r\n]/.test(text)||/\[\d+:\d+(?:\.\d+)?\]|<\d+:\d+(?:\.\d+)?>/.test(text)))throw Error('Row '+(i+1)+': LRC requires one line of text without timestamp tags.');
        return {time,end,text};
    });
    for(let i=1;i<rows.length;i++)if(rows[i].time<rows[i-1].time)throw Error('Row '+(i+1)+': start times must be in ascending order.');
    const p2=n=>String(n).padStart(2,'0'),p3=n=>String(n).padStart(3,'0');
    const clock=(t,sep)=>{const ms=Math.round(t*1000);return p2(Math.floor(ms/3600000))+':'+p2(Math.floor(ms/60000)%60)+':'+p2(Math.floor(ms/1000)%60)+sep+p3(ms%1000);};
    const esc=s=>s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
    if(ext==='lrc'){
        // Preserve ordinary metadata; offset is already included in the parsed time.
        const headers=d.text.split(/\r?\n/).filter(l=>/^\[[a-z][\w-]*:.*\]\s*$/i.test(l)&&!/^\[offset:/i.test(l));
        return [...headers,...rows.map(r=>{const ms=Math.round(r.time*1000);const fraction=ms%1000;return '['+p2(Math.floor(ms/60000))+':'+p2(Math.floor(ms/1000)%60)+'.'+(fraction%10?p3(fraction):p2(fraction/10))+']'+r.text;})].join('\n')+'\n';
    }
    if(ext==='smi'||ext==='sami'){
        return '<SAMI>\n<HEAD><TITLE>Edited subtitles</TITLE><STYLE TYPE="text/css">\nP { margin: 0; text-align: center; } .HMP { Name: HMP; }\n</STYLE></HEAD>\n<BODY>\n'+rows.map(r=>'<SYNC Start='+Math.round(r.time*1000)+'><P Class=HMP>'+(r.text?esc(r.text).replace(/\r\n?|\n/g,'<BR>'):'&nbsp;')+'</P>').join('\n')+'\n</BODY>\n</SAMI>\n';
    }
    if(ext==='srt'||ext==='vtt'){
        const vtt=ext==='vtt', sep=vtt?'.':',';
        return (vtt?'WEBVTT\n\n':'')+rows.map((r,i)=>(vtt?'':(i+1)+'\n')+clock(r.time,sep)+' --> '+clock(r.end,sep)+'\n'+esc(r.text).replace(/\r\n?/g,'\n').replace(/\n[ \t]*\n/g,'\n')).join('\n\n')+'\n';
    }
    throw Error('Unsupported subtitle format: '+ext);
}
function hmpSubEditNode(tag,text,cls){
    const el=document.createElement(tag);if(text!=null)el.textContent=text;if(cls)el.className=cls;return el;
}
function hmpSubEditButton(label,fn){const b=hmpSubEditNode('button',label);b.type='button';b.onclick=fn;return b;}
function hmpSubEditHideMain(){const host=$('hmp-subedit-main');host.hidden=true;host._editToken=null;hmpSubEditMainFile=null;$('hmp-subedit-main-reopen').hidden=!hmpSubEditPendingFiles().length;}
function hmpSubEditClosePopup(){const dia=$('hmp-subedit-dialog');$('hmp-subedit-popup')._editToken=null;hmpSubEditPopupFile=null;if(dia.open)dia.close();}
function hmpSubEditSelectPending(host,file){
    const el=host.querySelector('.hmp-subedit-file-select');
    if(!el)return;
    const files=hmpSubEditPendingFiles();
    el.replaceChildren(...files.map((f,i)=>{const opt=hmpSubEditNode('option',f.name);opt.value=String(i);return opt;}));
    el.value=String(files.indexOf(file));el.hidden=files.length<=1;
    el.onchange=()=>{const f=files[+el.value];if(f)void hmpSubEditShow(f,false);};
}
function hmpSubEditRefresh(){
    const files=hmpSubEditPendingFiles(), fresh=files.find(f=>!hmpSubEditPending.has(f));
    hmpSubEditPending=new Set(files);
    $('hmp-subedit-pending').hidden=!files.length;$('hmp-subedit-main-reopen').hidden=!files.length||!$('hmp-subedit-main').hidden;
    $('hmp-subedit-open').disabled=!hmpCurrentSubtitleItem();
    if(hmpSubEditMainFile&&!hmpSubEditPending.has(hmpSubEditMainFile)){
        hmpSubEditHideMain();
        if(files.length)void hmpSubEditShow(files[0],false);
    }else if(hmpSubEditMainFile){
        hmpSubEditSelectPending($('hmp-subedit-main'),hmpSubEditMainFile);
    }else if(fresh)void hmpSubEditShow(fresh,false);
    if(hmpSubEditPopupFile&&!hmpSubEditRegistered(hmpSubEditPopupFile))hmpSubEditClosePopup();
}
async function hmpSubEditShow(file,mapped){
    const host=$(mapped?'hmp-subedit-popup':'hmp-subedit-main'), dia=$('hmp-subedit-dialog');
    const token=host._editToken={};
    host.onkeydown=null;host.onbeforeinput=null;
    if(mapped){hmpSubEditPopupFile=file;if(!dia.open)dia.showModal();}
    else{hmpSubEditMainFile=file;host.hidden=false;$('hmp-subedit-main-reopen').hidden=true;}
    host.replaceChildren(hmpSubEditNode('p','Loading '+file.name+'…'));
    let d;
    try{d=await hmpSubEditDraft(file);}catch(e){
        if(host._editToken!==token)return;
        host.replaceChildren(hmpSubEditNode('p',String(e.message||e)),hmpSubEditButton('Close',mapped?hmpSubEditClosePopup:hmpSubEditHideMain));return;
    }
    if(host._editToken!==token)return;
    const ext=hmpSubEditOutputExt(file), hasEnd=hmpSubEditHasEnd(file);
    const head=hmpSubEditNode('div',null,'hmp-subedit-head'), title=hmpSubEditNode('strong',(mapped?'Mapped lyrics · ':'Unmapped lyrics · ')+file.name);
    const pick=hmpSubEditNode('select',null,'hmp-subedit-file-select');pick.setAttribute('aria-label','Unmapped subtitle file');pick.hidden=true;
    head.append(title,pick,hmpSubEditButton('Close',mapped?hmpSubEditClosePopup:hmpSubEditHideMain));
    const note=hmpSubEditNode('div','Times are seconds on the original media timeline. Insert or delete rows anywhere. '+(!hasEnd?'A blank text row clears the current lyric. ':'')+'Saving rewrites a plain-text subtitle; original styling and word-level timing are not preserved.'+(ext!==hmpSubEditExt(file)?' ASS/SSA is saved as SRT to avoid silently overwriting styled subtitles.':''),'hmp-subedit-notice');
    const scroll=hmpSubEditNode('div',null,'hmp-subedit-scroll'), table=hmpSubEditNode('table',null,'hmp-subedit-table'), thead=hmpSubEditNode('thead'), tr=hmpSubEditNode('tr'), tbody=hmpSubEditNode('tbody');
    for(const v of ['#','Start (s)',...(hasEnd?['End (s)']:[]),'Lyrics / text','Rows'])tr.append(hmpSubEditNode('th',v));
    thead.append(tr);table.append(thead,tbody);scroll.append(table);
    const actions=hmpSubEditNode('div',null,'hmp-subedit-actions'), msg=hmpSubEditNode('span',null,'hmp-subedit-status');msg.setAttribute('role','status');
    const overLabel=hmpSubEditNode('label'), overwrite=hmpSubEditNode('input');overwrite.type='checkbox';
    overLabel.append(overwrite,document.createTextNode(' Save into original file if permitted'));overLabel.hidden=ext!==hmpSubEditExt(file);
    let saving=false;
    hmpSubHistoryBreak(d);
    const history=hmpSubHistory(d);
    const undo=hmpSubEditButton('↶ Undo',()=>doHistory(false));
    const redo=hmpSubEditButton('↷ Redo',()=>doHistory(true));
    undo.title='Undo (Ctrl+Z)';redo.title='Redo (Ctrl+Y / Ctrl+Shift+Z)';
    undo.setAttribute('aria-keyshortcuts','Control+Z Meta+Z');redo.setAttribute('aria-keyshortcuts','Control+Y Control+Shift+Z Meta+Shift+Z');
    undo.setAttribute('aria-label','Undo edit');redo.setAttribute('aria-label','Redo edit');
    function updateHistory(message=''){
        undo.disabled=saving||!history.undo.length;redo.disabled=saving||!history.redo.length;
        msg.textContent=d.dirty?(message?message+' · Unsaved changes':'Unsaved changes'):(message?message+' · No unsaved changes':'No unsaved changes');
    }
    const active=()=>host._editToken===token&&!saving&&!host.hidden;
    function doHistory(forward){
        if(!active())return false;
        const focused=document.activeElement, inCell=tbody.contains(focused)&&!!focused?.dataset?.subeditField;
        const caret=inCell?focused.selectionStart:null, scrollTop=scroll.scrollTop,scrollLeft=scroll.scrollLeft;
        const op=hmpSubHistoryStep(d,forward);
        if(!op){updateHistory(forward?'Nothing to redo':'Nothing to undo');return false;}
        if(op.kind==='edit'){
            const input=tbody.children[op.index]?.querySelector('[data-subedit-field="'+op.key+'"]');
            if(input)input.value=d.rows[op.index][op.key];
            else render();
        }else render();
        scroll.scrollTop=scrollTop;scroll.scrollLeft=scrollLeft;
        if(inCell){
            const row=tbody.children[Math.min(op.index,tbody.children.length-1)];
            const field=op.key||focused.dataset.subeditField;
            const input=row?.querySelector('[data-subedit-field="'+field+'"]')||row?.querySelector('input,textarea');
            input?.focus({preventScroll:true});
            if(input&&caret!=null&&typeof input.setSelectionRange==='function'&&input.type!=='number'){
                const p=Math.min(caret,input.value.length);input.setSelectionRange(p,p);
            }
        }
        updateHistory(forward?'Redone':'Undone');return true;
    }
    host.onkeydown=e=>{
        const command=hmpSubHistoryShortcut(e);if(!command||!active())return;
        e.preventDefault();e.stopPropagation();doHistory(command==='redo');
    };
    host.onbeforeinput=e=>{
        if(!active()||e.isComposing||!e.cancelable||!['historyUndo','historyRedo'].includes(e.inputType))return;
        e.preventDefault();e.stopPropagation();doHistory(e.inputType==='historyRedo');
    };
    function render(){
        tbody.replaceChildren();
        d.rows.forEach((row,i)=>{
            const r=hmpSubEditNode('tr');r.append(hmpSubEditNode('td',String(i+1)));
            const cell=(key,type)=>{
                const td=hmpSubEditNode('td'), input=hmpSubEditNode(type==='text'&&ext!=='lrc'?'textarea':'input');
                if(input.tagName==='INPUT'){input.type=type;if(type==='number'){input.step='0.001';input.min='0';}}
                input.value=row[key];input.dataset.subeditField=key;input.setAttribute('aria-label','Row '+(i+1)+' '+key);
                let group={};
                input.onfocus=()=>{group={};hmpSubHistoryBreak(d);};
                input.onblur=()=>hmpSubHistoryBreak(d);
                input.oninput=e=>{
                    if(!active()){input.value=row[key];return;}
                    // On platforms whose native history beforeinput is not cancelable,
                    // discard that native value and run our table history instead.
                    if(['historyUndo','historyRedo'].includes(e.inputType)){
                        input.value=row[key];doHistory(e.inputType==='historyRedo');return;
                    }
                    const isolated=/^insertFrom|^deleteBy|^insertLineBreak|^insertParagraph/.test(e.inputType||'');
                    if(isolated)hmpSubHistoryBreak(d);
                    if(hmpSubHistoryEdit(d,i,key,input.value,isolated?null:group))updateHistory();
                    if(isolated)hmpSubHistoryBreak(d);
                };td.append(input);r.append(td);
            };
            cell('time','number');if(hasEnd)cell('end','number');cell('text','text');
            const tools=hmpSubEditNode('td');
            const add=hmpSubEditButton('+',()=>{if(!active())return;hmpSubEditInsert(d,i+1,hasEnd);render();updateHistory();tbody.children[i+1]?.querySelector('input')?.focus();});add.title='Insert row below';add.setAttribute('aria-label','Insert after row '+(i+1));
            const del=hmpSubEditButton('−',()=>{if(!active())return;hmpSubHistoryDelete(d,i);render();updateHistory();});del.title='Delete row';del.setAttribute('aria-label','Delete row '+(i+1));
            tools.append(add,del);r.append(tools);tbody.append(r);
        });
    }
    const first=hmpSubEditButton('Insert first row',()=>{if(!active())return;hmpSubEditInsert(d,0,hasEnd);render();updateHistory();tbody.querySelector('input')?.focus();});
    const save=hmpSubEditButton('Save edited lyrics',async()=>{
        if(saving||!active())return;
        const disabledBefore=new Map();
        try{
            if(!hmpSubEditRegistered(file))throw Error('This subtitle was replaced or removed. Reopen the current subtitle before saving.');
            if(!d.dirty){msg.textContent='No changes to save.';return;}
            if(!d.rows.length&&!confirm('Save an empty subtitle?'))return;
            const text=hmpSubEditSerialize(d,file), outputName=ext===hmpSubEditExt(file)?file.name:file.name.replace(/\.[^.]+$/,'.'+ext);
            let bytes=hmpEncodeSubtitle(text,d.info,d.orig);
            if(!bytes){if(!confirm('Some characters cannot be saved in the original encoding. Save as UTF-8 instead?'))return;const u=new TextEncoder().encode(text);bytes=new Uint8Array(3+u.length);bytes.set([0xef,0xbb,0xbf]);bytes.set(u,3);}
            saving=true;hmpSubHistoryBreak(d);msg.textContent='Saving…';
            // Keep the snapshot immutable during a permission prompt or file write.
            for(const e of host.querySelectorAll('input,textarea,select,button')){disabledBefore.set(e,e.disabled);e.disabled=true;}
            let target={},saved=false;
            if(overwrite.checked&&ext===hmpSubEditExt(file)){
                target=await hmpWritableHandle(file);
                if(target.cancel){msg.textContent='Save cancelled.';return;}
                if(!hmpSubEditRegistered(file))throw Error('The subtitle changed while saving.');
                if(target.h){
                    try{
                        const known=hmpSubHandles.get(file);
                        if(known===target.h&&target.h.getFile){const disk=await target.h.getFile();if(disk.size!==file.size||disk.lastModified!==file.lastModified)throw Error('Original file changed on disk');}
                        await hmpWriteHandle(target.h,bytes);saved=true;
                    }catch(e){console.warn('Subtitle write failed; downloading instead',e);}
                }
            }
            if(!saved)hmpDownloadBytes(bytes,outputName);
            let writtenTime=Date.now();
            if(saved){try{writtenTime=(await target.h.getFile()).lastModified;}catch{}}
            const fixed=new File([bytes],outputName,{type:'text/plain',lastModified:writtenTime});
            if(saved)hmpTagHandle(fixed,target.h);
            // A concurrently opened file must not be overwritten in the playlist.
            if(!hmpSubEditRegistered(file)){msg.textContent='File saved; the playlist changed, so the new mapping was not applied.';return;}
            hmpClearSubtitleUndo();
            hmpSwapSubtitle(file,fixed);
            // Rebind the same draft to the saved File. Undo/redo survives saving;
            // its saved revision and encoding baseline now refer to this new file.
            d.orig=bytes;d.info=hmpSniffSubtitle(bytes);d.text=text;hmpSubHistorySave(d);
            hmpSubEditDrafts.delete(file);hmpSubEditDrafts.set(fixed,Promise.resolve(d));
            const cur=hmpCurrentSubtitleItem();
            if(cur?.subtitle===fixed)await applySubtitle(cur);
            if(host._editToken===token){
                if(mapped){hmpSubEditPopupFile=fixed;await hmpSubEditShow(fixed,true);}
                else if(hmpSubEditPendingFiles().includes(fixed)){hmpSubEditMainFile=fixed;await hmpSubEditShow(fixed,false);}
                else hmpSubEditHideMain();
            }
            renderPlaylist();
            status('Edited subtitles saved: '+outputName);
            const s=host.querySelector('.hmp-subedit-status');if(s)s.textContent=saved?'Saved into file.':'Saved copy; active subtitle updated.';
        }catch(e){msg.textContent=String(e.message||e);}
        finally{
            saving=false;
            // Only restore controls belonging to the old editor, not a new file opened by save.
            for(const [e,wasDisabled] of disabledBefore)if(host.contains(e))e.disabled=wasDisabled;
            if(host._editToken===token){undo.disabled=!history.undo.length;redo.disabled=!history.redo.length;}
        }
    });
    actions.append(msg,overLabel,first,save);
    head.insertBefore(undo,head.lastElementChild);head.insertBefore(redo,head.lastElementChild);
    host.replaceChildren(head,note,scroll,actions);
    if(!mapped)hmpSubEditSelectPending(host,file);
    render();updateHistory();
}
$('hmp-subedit-open').onclick=()=>{const item=hmpCurrentSubtitleItem();if(item)void hmpSubEditShow(item.subtitle,true);};
$('hmp-subedit-main-reopen').onclick=()=>{const f=hmpSubEditPendingFiles()[0];if(f)void hmpSubEditShow(f,false);};
$('hmp-subedit-pending').onclick=()=>{const file=hmpSubEditPendingFiles()[0];if(file){if($('settings').open)$('settings').close();void hmpSubEditShow(file,false);}};
$('hmp-subedit-dialog').addEventListener('close',()=>{hmpSubEditPopupFile=null;$('hmp-subedit-popup')._editToken=null;});

async function hmpApplySubtitleOffset(){
 const item=hmpCurrentSubtitleItem(),d=hmpSubtitleOffset;if(!item)return;if(!d){status('Subtitle offset is 0 — nothing to apply');return;}
 const file=item.subtitle,ext=file.name.split('.').pop().toLowerCase();
 if(!hmpSubExt.test(file.name))throw Error('Not a subtitle file: '+file.name);
 // Ask for write access first, while the click still counts as a user action.
 const target=await hmpWritableHandle(file);if(target.cancel){hmpSubNote('Not saved — the subtitle file was not changed.');return;}
 const orig=new Uint8Array(await file.arrayBuffer()),info=hmpSniffSubtitle(orig);
 const text=hmpShiftSubtitleText(new TextDecoder(info.enc,{ignoreBOM:true}).decode(orig.subarray(info.bom)),ext,d);
 let bytes=hmpEncodeSubtitle(text,info,orig);
 if(!bytes){if(!confirm('This subtitle file has characters that cannot be saved in its original encoding ('+info.enc.toUpperCase()+'). Save it as UTF-8 instead? Most players read UTF-8.')){hmpSubNote('Not saved — the subtitle file was not changed.');return;}const u=new TextEncoder().encode(text);bytes=new Uint8Array(3+u.length);bytes.set([0xEF,0xBB,0xBF]);bytes.set(u,3);}
 let saved=false;
 if(target.h){try{await hmpWriteHandle(target.h,bytes);saved=true;}catch(e){console.warn('Saving into the original file failed',e);}}
 if(!saved)hmpDownloadBytes(bytes,file.name);
 const fixed=new File([bytes],file.name,{type:file.type||'text/plain',lastModified:Date.now()});
 if(saved)hmpTagHandle(fixed,target.h);
 hmpSwapSubtitle(file,fixed);
 hmpSubtitleOffset=0;$('subtitle-offset').value='0';
 await applySubtitle(item);
 hmpSubUndo={from:fixed,bytes:orig,name:file.name,type:file.type,handle:saved?target.h:null};$('subtitle-offset-undo').hidden=false;hmpSubEditRefresh();
 const shift='Subtitle timing shifted '+(d>0?'+':'')+d+' s';
 hmpSubNote(saved?shift+' and saved into "'+file.name+'".':shift+'. '+(target.denied?'Permission to change the file was not given':target.h?'The file could not be changed':'This browser cannot change files directly')+', so a corrected copy named "'+file.name+'" was downloaded — replace the old file with it.');
}
async function hmpUndoSubtitleOffset(){
 const u=hmpSubUndo;if(!u)return;hmpClearSubtitleUndo();
 let saved=false;if(u.handle&&await hmpEnsureWrite(u.handle,u.name)){try{await hmpWriteHandle(u.handle,u.bytes);saved=true;}catch(e){console.warn('Undo write failed',e);}}
 if(!saved)hmpDownloadBytes(u.bytes,u.name);
 const back=new File([u.bytes],u.name,{type:u.type||'text/plain',lastModified:Date.now()});if(saved)hmpTagHandle(back,u.handle);
 hmpSwapSubtitle(u.from,back);const item=hmpCurrentSubtitleItem();if(item?.subtitle===back)await applySubtitle(item);hmpSubEditRefresh();
 hmpSubNote(saved?'Undone — the original timing was written back into "'+u.name+'".':'Undone in the player. The original was downloaded again as "'+u.name+'" in case you already replaced the file.');
}
$('subtitle-offset').addEventListener('input',e=>{const v=parseFloat(e.target.value);const next=Number.isFinite(v)?v:0;if(next!==hmpSubtitleOffset){hmpSubtitleOffset=next;if($('vocal-enabled').checked){player.pause();clearVocal();}}});
$('subtitle-offset-apply').addEventListener('click',()=>run(hmpApplySubtitleOffset));
$('subtitle-offset-undo').addEventListener('click',()=>run(hmpUndoSubtitleOffset));
async function hmpWalkFolder(dir,prefix,out,depth=0){if(depth>16)return;for await(const h of dir.values()){const p=prefix+h.name;if(h.kind==='file'){try{out.push([p,hmpTagHandle(await h.getFile(),h)]);}catch(e){console.warn('Skipped',p,e);}}else if(h.kind==='directory')await hmpWalkFolder(h,p+'/',out,depth+1);}}
// A folder dropped on the page: its supported files are opened like File > Open Folder. An empty or unreadable folder gets a plain message instead of a "file is empty" error.
async function hmpReadDroppedFolders(list,dirEnts){const out=[],names=[];let unreadable=0;const files=[];
 const walk=async(ent,depth)=>{if(files.length>=5000||depth>16)return;if(ent.isFile){try{files.push(await new Promise((res,rej)=>ent.file(res,rej)));}catch{unreadable++;}return;}
  if(!ent.isDirectory)return;let rd;try{rd=ent.createReader();}catch{unreadable++;return;}
  for(;;){let batch;try{batch=await new Promise((res,rej)=>rd.readEntries(res,rej));}catch{unreadable++;return;}if(!batch.length||files.length>=5000)return;for(const c of batch)await walk(c,depth+1);}};
 for(const d of dirEnts){names.push(d.name);await walk(d,0);}
 const keep=files.filter(f=>{try{return hmpFolderKeep(f)}catch{return false}});
 if(!keep.length)status(unreadable&&!files.length?'The folder "'+names[0]+'" could not be read. Try File > Open Folder… instead.':files.length?'No files this app can show were found in "'+names[0]+'".':'The folder "'+names[0]+'" is empty.');
 return keep;}
$('music-folder').addEventListener('click',e=>{if(!hmpCanPick()||typeof globalThis.showDirectoryPicker!=='function')return;e.preventDefault();run(async()=>{let dir;try{dir=await globalThis.showDirectoryPicker({id:'hmp-folder',mode:'readwrite'});}catch(err){if(err?.name!=='AbortError'){hmpFsBroken=true;console.warn('Folder picker unavailable, using the standard dialog:',err);status('Please click Open Folder again to choose the folder.');}return;}status('Reading folder "'+dir.name+'" …');const found=[];await hmpWalkFolder(dir,dir.name+'/',found);const keep=found.filter(([,f])=>hmpFolderKeep(f));keep.sort((x,y)=>x[0].localeCompare(y[0],undefined,{numeric:true}));if(keep.length)await files(keep.map(x=>x[1]));else status('No media files found in "'+dir.name+'".');});});

setInterval(()=>{const b=$('subtitle-offset-apply');const off=!hmpCurrentSubtitleItem();if(b.disabled!==off)b.disabled=off;$('hmp-subedit-open').disabled=off;},400);

// MIDI playback effects: balance/chorus/reverb/compressor reuse the media route; EQ and noise
// reduction run in a real-time AudioWorklet. Bypassed for audio/video (they have their own route)
// and disabled when the MIDI mapper is an external device (no audio passes through the browser).
const HMP_MIDI_FX_WORKLET=String.raw`
class HmpMidiFx extends AudioWorkletProcessor{
 constructor(){super();const n=this.n=2048,h=this.h=1024;this.amount=0;this.eq=null;
  this.win=new Float32Array(n);for(let i=0;i<n;i++)this.win[i]=Math.sin(Math.PI*(i+.5)/n);
  this.cs=new Float32Array(n/2);this.sn=new Float32Array(n/2);for(let i=0;i<n/2;i++){this.cs[i]=Math.cos(2*Math.PI*i/n);this.sn[i]=-Math.sin(2*Math.PI*i/n);}
  this.rev=new Uint32Array(n);for(let i=0,j=0;i<n;i++){this.rev[i]=j;let b=n>>1;while(b&&(j&b)){j^=b;b>>=1;}j^=b;}
  this.re=new Float32Array(n);this.im=new Float32Array(n);this.vals=new Float32Array(48);
  this.reset();
  this.active=false;this.port.onmessage=e=>{const d=e.data;if('amount' in d)this.amount=d.amount;if('eq' in d)this.eq=d.eq;if('active' in d)this.active=d.active;if(d.reset)this.reset();};
 }
 reset(){const h=this.h;this.fill=0;this.frame=0;
  this.ch=[0,1].map(()=>({prev:new Float32Array(h),next:new Float32Array(h),tail:new Float32Array(h),gain:new Float32Array(h+1).fill(1),hist:Array.from({length:48},()=>new Float32Array(h+1)),histN:0,histI:0,floor:null,quiet:new Float32Array(h+1)}));
  this.q=[new Float32Array(4*h),new Float32Array(4*h)];this.qr=0;this.qw=h;this.qn=h;}
 fft(inv){const n=this.n,re=this.re,im=this.im,rev=this.rev;
  for(let i=0;i<n;i++){const j=rev[i];if(j>i){let t=re[i];re[i]=re[j];re[j]=t;t=im[i];im[i]=im[j];im[j]=t;}}
  for(let size=2;size<=n;size<<=1){const half=size>>1,step=n/size;
   for(let i=0;i<n;i+=size)for(let k=0;k<half;k++){const c=this.cs[k*step],sv=inv?-this.sn[k*step]:this.sn[k*step],a=i+k,b=a+half;
    const tr=re[b]*c-im[b]*sv,ti=re[b]*sv+im[b]*c;re[b]=re[a]-tr;im[b]=im[a]-ti;re[a]+=tr;im[a]+=ti;}}
  if(inv){const f=1/n;for(let i=0;i<n;i++){re[i]*=f;im[i]*=f;}}}
 // Running noise floor: 20th percentile of a decimated ~9 s spectral history, then a local median (same rule as audio files).
 updateFloor(c){const h=this.h,N=c.histN,v=this.vals.subarray(0,N);
  for(let k=0;k<=h;k++){for(let f=0;f<N;f++)v[f]=c.hist[f][k];v.sort();c.quiet[k]=v[Math.floor((N-1)*.2)]*3.5;}
  const fl=c.floor||(c.floor=new Float32Array(h+1)),w=[];
  for(let k=0;k<=h;k++){w.length=0;for(let j=Math.max(0,k-4);j<=Math.min(h,k+4);j++)w.push(c.quiet[j]);w.sort((a,b)=>a-b);fl[k]=Math.min(c.quiet[k],w[w.length>>1]*1.8);}}
 step(ci,keep){const {n,h,win,re,im}=this,c=this.ch[ci];
  for(let i=0;i<h;i++){re[i]=c.prev[i]*win[i];re[i+h]=c.next[i]*win[i+h];}
  im.fill(0);this.fft(false);
  if(this.amount&&keep){const H=c.hist[c.histI];for(let k=0;k<=h;k++)H[k]=re[k]*re[k]+im[k]*im[k];c.histI=(c.histI+1)%48;c.histN=Math.min(48,c.histN+1);if(c.histN>=4)this.updateFloor(c);}
  for(let k=0;k<=h;k++){let g=1;
   if(this.amount&&c.floor){const p=re[k]*re[k]+im[k]*im[k];const target=Math.sqrt(Math.max(.025,1-1.8*c.floor[k]/Math.max(p,1e-12)));const wet=1-this.amount*(1-target);g=c.gain[k]=.25*c.gain[k]+.75*wet;}else c.gain[k]=1;
   if(this.eq)g*=this.eq[k];
   re[k]*=g;im[k]*=g;if(k&&k<h){re[n-k]*=g;im[n-k]*=g;}}
  this.fft(true);
  const q=this.q[ci],L=q.length;let w=this.qw;
  for(let i=0;i<h;i++){q[w]=c.tail[i]+re[i]*win[i];w=(w+1)%L;c.tail[i]=re[i+h]*win[i+h];c.prev[i]=c.next[i];}
  return w;}
 process(inputs,outputs){if(!this.active)return true;const inp=inputs[0]||[],out=outputs[0],N=out[0].length,h=this.h;
  let i=0;while(i<N){const k=Math.min(N-i,h-this.fill);
   for(let ci=0;ci<2;ci++){const src=inp[ci]||inp[0],dst=this.ch[ci].next;if(src)dst.set(src.subarray(i,i+k),this.fill);else dst.fill(0,this.fill,this.fill+k);}
   this.fill+=k;i+=k;
   if(this.fill===h){const keep=(this.frame++&7)===0;let w=this.qw;for(let ci=0;ci<2;ci++)w=this.step(ci,keep);this.qw=w;this.qn+=h;this.fill=0;}}
  const L=this.q[0].length;
  for(let ci=0;ci<out.length;ci++){const q=this.q[Math.min(ci,1)];let r=this.qr;for(let j=0;j<N;j++){out[ci][j]=this.qn>j?q[r]:0;r=(r+1)%L;}}
  const used=Math.min(N,this.qn);this.qr=(this.qr+used)%L;this.qn-=used;return true;}
}
registerProcessor('hmp-midi-fx',HmpMidiFx);
`;
const hmpMidiFx={ctx:null};
function hmpMidiInternalMapper(){const v=$('midioutput').value;return v===''||v==='internal-mev';}
// Automatic MIDI volume: the constant chosen during the initial scan (large-midi-worker) for the whole file.
// The default SF2 render is very quiet (about -45 dBFS RMS), so the constant is an absolute gain that brings the file to about
// -17 dBFS RMS. A soft limiter (ceiling -1 dBFS) follows it in live playback and in WAV export: both give the same level and
// nothing ever clips. localStorage hmp.autoVolume='0' disables the gain and the limiter.
const HMP_LIM_KNEE=.6,HMP_LIM_CEIL=.89;
function hmpAutoVolumeOn(){try{return localStorage.getItem('hmp.autoVolume')!=='0';}catch{return true;}}
function hmpSongGainOf(song){const g=+song?.hmpGain;return hmpAutoVolumeOn()&&Number.isFinite(g)&&g>0?g:1;}
function hmpSongLimited(song){const g=+song?.hmpGain;return hmpAutoVolumeOn()&&Number.isFinite(g)&&g>0;}
function hmpSoftLimit(x){const a=x<0?-x:x;if(a<=HMP_LIM_KNEE)return x;const w=HMP_LIM_CEIL-HMP_LIM_KNEE,y=HMP_LIM_KNEE+w*Math.tanh((a-HMP_LIM_KNEE)/w);return x<0?-y:y;}
let hmpLimCurve=null;
function hmpLimiterCurve(){if(!hmpLimCurve){const n=4097;hmpLimCurve=new Float32Array(n);for(let i=0;i<n;i++)hmpLimCurve[i]=hmpSoftLimit((i/(n-1)*2-1)*2);}return hmpLimCurve;} // the shaper input is the signal / 2
function hmpApplySongGain(){const f=hmpMidiFx;if(!f?.song||!f.ctx)return;const lim=hmpSongLimited(player.song),g=hmpSongGainOf(player.song),now=f.ctx.currentTime;f.song.gain.cancelScheduledValues(now);f.song.gain.setTargetAtTime(lim?g/2:1,now,.02);if(f.limOn!==lim){f.lim.curve=lim?hmpLimiterCurve():null;f.limOn=lim;}}
function hmpMidiFxAttach(c,master){
 const f=hmpMidiFx;f.ctx=c;f.key=null;f.node=null;f.via=null;f.on=null;
 f.bypass=c.createGain();f.wet=c.createGain();f.wet.gain.value=0;f.song=c.createGain();f.lim=c.createWaveShaper();f.lim.oversample='none';f.limOn=false;
 master.connect(f.song);f.song.connect(f.lim);f.lim.connect(f.bypass);f.bypass.connect(c.destination);f.lim.connect(f.wet);hmpApplySongGain();
 f.route=require("./media-effects.js").createMediaEffects(c,c.destination,0,0,0);
 f.wet.connect(f.route.input);f.via='direct';
 if(c.audioWorklet){const url=URL.createObjectURL(new Blob([HMP_MIDI_FX_WORKLET],{type:'text/javascript'}));
  c.audioWorklet.addModule(url).then(()=>{if(f.ctx!==c)return;f.node=new AudioWorkletNode(c,'hmp-midi-fx',{numberOfInputs:1,numberOfOutputs:1,outputChannelCount:[2],channelCount:2,channelCountMode:'explicit',channelInterpretation:'speakers'});f.node.connect(f.route.input);f.key=null;hmpMidiFxUpdate();}).catch(e=>console.warn('MIDI EQ/noise worklet unavailable',e)).finally(()=>URL.revokeObjectURL(url));}
 hmpMidiFxUpdate();
}
function hmpMidiFxUpdate(){
 const f=hmpMidiFx;if(!f.ctx)return;
 const on=!player.audioBuffer&&!player.video&&!player.segmentedMedia&&hmpMidiInternalMapper();
 const now=f.ctx.currentTime;
 if(f.on!==on){f.on=on;for(const [g,v] of [[f.wet.gain,on?1:0],[f.bypass.gain,on?0:1]]){g.cancelScheduledValues(now);g.setTargetAtTime(v,now,.01);}}
 const pts=player.mediaEQ||[],eqOn=pts.some(p=>Math.abs(p.db)>1e-8),noise=Math.max(0,Math.min(100,+player.mediaNoise||0));
 const key=JSON.stringify([on,player.mediaBalance||0,player.mediaChorus||0,player.mediaReverb||0,!!player.mediaCompressor,player.compressorThreshold??-24,player.compressorRatio??4,noise,eqOn&&pts,!!f.node]);
 if(key===f.key)return;f.key=key;
 f.route.set(on?player.mediaBalance||0:0);f.route.setEffects(on?player.mediaChorus||0:0,on?player.mediaReverb||0:0);
 f.route.setCompressor(on&&!!player.mediaCompressor,player.compressorThreshold??-24,player.compressorRatio??4);
 const fft=on&&!!f.node&&(noise>0||eqOn),via=fft?'node':'direct';
 if(f.node)f.node.port.postMessage({amount:noise/100,eq:eqOn?require("./media-eq.js").eqBins(pts,2048,f.ctx.sampleRate):null,active:fft});
 if(f.via!==via){f.wet.disconnect();if(fft){f.node.port.postMessage({reset:true});f.wet.connect(f.node);}else f.wet.connect(f.route.input);f.via=via;}
}
function hmpMidiFxSync(){
 const media=!!player.audioBuffer||!!player.video||!!player.segmentedMedia,off=!media&&!hmpMidiInternalMapper();
 for(const id of ['media-balance','media-chorus','media-reverb','media-noise','media-compressor','compressor-threshold','compressor-ratio','media-eq-reset'])if($(id).disabled!==off)$(id).disabled=off;
 const eq=$('media-eq-row');eq.style.pointerEvents=off?'none':'';eq.style.opacity=off?'.5':'';
 const tip=off?'Unavailable with an external MIDI device (audio does not pass through HMP)':'';for(const id of ['media-balance-row','media-chorus-row','media-reverb-row','media-noise-row','media-compressor-row','media-eq-row'])$(id).title=tip;
 hmpMidiFxUpdate();
}
for(const k of ['setMediaBalance','setMediaEffects','setMediaNoise','setMediaEQ','setCompressor']){const o=player[k].bind(player);player[k]=(...a)=>{const r=o(...a);hmpMidiFxUpdate();return r;};}
{const o=player.load.bind(player);player.load=(...a)=>{const r=o(...a);hmpApplySongGain();return r;};}
$('midioutput').addEventListener('change',()=>setTimeout(hmpMidiFxSync,0));
setInterval(hmpMidiFxSync,500);
// Chords, key and BPM for audio files, computed from FFT spectra in a worker (no MIDI transcription).
// One copy of the analysis worker: hmp-chord-worker.js (also used by hmp-window-analysis.js). Blob workers cannot importScripts relative URLs, so the page folder is passed in.
const HMP_ANALYSIS_WORKER='self.__hmpBase='+JSON.stringify(new URL('./',location.href).href)+';importScripts(self.__hmpBase+"hmp-chord-worker.js?v=944fc9aa");';
const hmpAudioAnalysis=new WeakMap();
try{$('audio-analysis').checked=localStorage.getItem('hmp.audioAnalysis')!=='false';}catch{}
$('audio-analysis').addEventListener('change',e=>{try{localStorage.setItem('hmp.audioAnalysis',String(e.target.checked));}catch{}});
const hmpAudioFiles=new WeakMap();
// Downmix in ~1 ms slices (no long main-thread task), then analyse in a worker. job.terminate() cancels.
function hmpAnalyzeBuffer(buf,job){return new Promise((resolve,reject)=>{let w=null,dead=false;job.terminate=()=>{dead=true;w?.terminate();reject(new DOMException('Cancelled','AbortError'));};
 (async()=>{const fct=Math.max(1,Math.floor(buf.sampleRate/20000)),n=buf.numberOfChannels,x=new Float32Array(Math.floor(buf.length/fct)),STEP=65536,chs=[];
 // copyFromChannel per slice: getChannelData() would copy the whole decode on the main thread at once (~35 ms for 3 min stereo).
 for(let c=0;c<n;c++)chs.push(new Float32Array(STEP*fct));
 let ts=performance.now();const mc=new MessageChannel();
 for(let j0=0;j0<x.length;j0+=STEP){const j1=Math.min(x.length,j0+STEP);for(let c=0;c<n;c++)buf.copyFromChannel(chs[c],c,j0*fct);for(let j=j0,i=0;j<j1;j++){let s=0;for(let k=0;k<fct;k++,i++)for(let c=0;c<n;c++)s+=chs[c][i];x[j]=s/(fct*n);}
  if(j1<x.length&&performance.now()-ts>=3){await new Promise(r=>{mc.port1.onmessage=()=>r();mc.port2.postMessage(0);});ts=performance.now();if(dead)return;}}
 const url=URL.createObjectURL(new Blob([HMP_ANALYSIS_WORKER],{type:'text/javascript'}));w=new Worker(url);URL.revokeObjectURL(url);
 mc.port1.close();job.w=w;w.onmessage=e=>{const d=e.data;if(d.progress!==undefined){job.progress=d.progress;return;}if(d.partial){if('partial' in job){job.partial=d.partial;job.rev=(job.rev||0)+1;}return;}w.terminate();if(d.ok)resolve(d.result);else reject(Error(d.error));};
 w.onerror=e=>{w.terminate();reject(Error(e.message||'analysis failed'));};
 w.postMessage({x,rate:buf.sampleRate/fct,pos:job.pos||0,opts:{progressive:'partial' in job}},[x.buffer]);})().catch(reject);});}
function hmpRunAudioAnalysis(job,x,rate,done){
 const url=URL.createObjectURL(new Blob([HMP_ANALYSIS_WORKER],{type:'text/javascript'})),w=new Worker(url);URL.revokeObjectURL(url);
 w.onmessage=e=>{const d=e.data;if(d.progress!==undefined){job.progress=d.progress;return;}w.terminate();if(d.ok)job.result=done?done(d.result):d.result;else job.error=d.error;};
 w.onerror=e=>{job.error=e.message||'analysis failed';w.terminate();};
 w.postMessage({x,rate},[x.buffer]);
 return job;
}
function hmpStartAudioAnalysis(buf,t){
 const job={progress:0,result:null,error:null,partial:null,rev:0,pos:Number.isFinite(t)?t:0,focusT:Number.isFinite(t)?t:0,focusAt:0};hmpAudioAnalysis.set(buf,job);
 hmpAnalyzeBuffer(buf,job).then(result=>{job.result=result;const f=hmpAudioFiles.get(buf);if(f){bgRec(f).analysis=result;hmpSmallPut(f,{analysis:result});}}).catch(e=>{if(e.name!=='AbortError')job.error=e.message||String(e);});
 return job;
}
// On open: reuse the remembered analysis; until the lookup answers, hold the slot so no worker starts.
function hmpSeedAnalysis(buf,file){if(hmpAudioAnalysis.get(buf))return;const known=hmpPrepared.get(file)?.analysis;if(known){hmpAudioAnalysis.set(buf,{progress:1,result:known,error:null});return;}
 const hold={progress:0,result:null,error:null};hmpAudioAnalysis.set(buf,hold);
 hmpSmallGet(file).then(v=>v.analysis,()=>null).then(a=>{if(hmpAudioAnalysis.get(buf)!==hold)return;if(a){hold.result=a;hold.progress=1;bgRec(file).analysis=a;}else hmpAudioAnalysis.delete(buf);});}
// Smooth view clock for the scrolling spectrogram and its overlays. player.time follows AudioContext.currentTime, which
// advances in steps (and repeats while a frame is late), so drawing straight from it is stop-and-go. The view time T
// instead extrapolates from the animation-frame timestamp at the playback rate and is pulled gently towards player.time
// (first-order loop, 1.5 % per frame): one monotonic source, a constant small lag, no jumping between two clocks. It snaps
// only when the error exceeds 150 ms (seek/restart); pause holds the last value.
const hmpClk = { T: 0, p: null, on: false, arm: false, raw0: 0 };
function hmpViewTime(raw, p) {
 const c = hmpClk, dt = c.p === null ? 0 : Math.max(0, p - c.p); c.p = p;
 if (!Number.isFinite(raw)) raw = 0;
 if(player.pcmJob?.automated){c.T=raw;c.on=false;return raw;}
 if (!player.playing || player.video) { c.on = false; if (Math.abs(raw - c.T) > .03) c.T = raw; return c.T; }
 if (!c.on) { c.on = true; c.arm = true; c.raw0 = raw; }
 // After a start the audio clock stays at the start position until the first block plays: hold until it moves.
 if (c.arm) { if (raw === c.raw0 && Math.abs(raw - c.T) <= .15) return c.T; c.arm = false; }
 const pred = c.T + dt * (player.segmentedMedia?.engine.speed ?? player.speed) / 1000, err = raw - pred;
 c.T = Math.abs(err) > .15 ? raw : pred + err * .015;
 const d = player.song?.duration; if (d > 0) c.T = Math.max(0,Math.min(d,c.T));
 return c.T;
}
// Index of the last chord starting at or before t in a sorted chord list (-1 before the first).
function hmpChordAt(chords, t) { let lo = 0, hi = chords.length; while (lo < hi) { const m = (lo + hi) >> 1; if (chords[m].start <= t + 1e-6) lo = m + 1; else hi = m; } return lo - 1; }
// 'N' (audio) and '?' (MIDI, silent bar) mean no chord.
const hmpNoChord = n => n === 'N' || n === '?';
function hmpChordRoot(n) { const m = /^[A-G][#b]?/.exec(n); return m ? m[0] : n; }
// Progressive analysis. The worker analyses the block at the playback position first, so it is told where playback is (at most every
// ~0.5 s; at once after a jump). Before the worker exists the position is just remembered for its start message.
function hmpAnaFocus(job, t) {
 if (!('partial' in job) || job.result || job.error) return;
 if (!job.w) { job.pos = job.focusT = t; return; }
 const now = performance.now(), d = Math.abs(t - (job.focusT ?? 0)), gap = now - (job.focusAt || 0);
 if ((d > .75 && gap >= 500) || (d > 2 && gap >= 100)) { job.focusT = t; job.focusAt = now; job.w.postMessage({ focus: t }); }
}
// Smooth hand-over from the chords on screen to a newer provisional (or the final) result, so nothing blinks: each new chord is
// matched with a displayed one of the same name that overlaps it, which then glides to its new start/end over ~450 ms (a chord that
// did not change stays put); a chord without a partner fades in, a displayed chord that has no partner fades out.
function hmpMorphBuild(from, to) {
 from = from.slice().sort((a, b) => a.start - b.start); const items = [], used = new Uint8Array(from.length); let j0 = 0;
 for (const c of to) {
  while (j0 < from.length && from[j0].end <= c.start - 4) j0++;
  let best = -1, bo = 0;
  for (let j = j0; j < from.length && from[j].start < c.end; j++) { const o = from[j]; if (used[j] || o.name !== c.name) continue; const ov = Math.min(c.end, o.end) - Math.max(c.start, o.start); if (ov > bo) { bo = ov; best = j; } }
  if (best >= 0 && bo >= .35 * Math.min(c.end - c.start, from[best].end - from[best].start)) { const o = from[best]; used[best] = 1; items.push({ name: c.name, s0: o.start, e0: o.end, a0: o.al, s1: c.start, e1: c.end, a1: 1 }); }
  else items.push({ name: c.name, s0: c.start, e0: c.end, a0: 0, s1: c.start, e1: c.end, a1: 1 });
 }
 for (let j = 0; j < from.length; j++) if (!used[j] && from[j].al > 0) items.push({ name: from[j].name, s0: from[j].start, e0: from[j].end, a0: from[j].al, s1: from[j].start, e1: from[j].end, a1: 0 });
 return items;
}
function hmpMorphList(v, now) {
 const u = Math.min(1, (now - v.t0) / 450), e = u * u * (3 - 2 * u), out = [];
 for (const m of v.items) { const al = m.a0 + (m.a1 - m.a0) * e; if (al > .004) out.push({ start: m.s0 + (m.s1 - m.s0) * e, end: m.e0 + (m.e1 - m.e0) * e, name: m.name, al }); }
 return out;
}
// The result a progressive job currently shows: its provisional or final chords, plus the morph state while they change.
function hmpAnaView(job) {
 const next = job.result || job.partial; if (!next) return null;
 let v = job.vw; if (!v) return job.vw = { cur: next, items: null, list: null, t0: 0 };
 const now = performance.now();
 if (v.cur !== next) {
  const from = v.items ? hmpMorphList(v, now) : v.cur.chords.map(c => ({ start: c.start, end: c.end, name: c.name, al: 1 }));
  v.items = hmpMorphBuild(from, next.chords); v.cur = next; v.t0 = now;
 }
 if (v.items) { if (now - v.t0 >= 450) { v.items = null; v.list = null; } else v.list = hmpMorphList(v, now); }
 return v;
}
// What the overlay depends on besides the time: lets a paused view repaint when the analysis state changes.
function hmpAnalysisSig(midiJob) {
 const buf = player.audioBuffer; if ((!buf && !midiJob) || !$('audio-analysis').checked) return '';
 const job = midiJob || hmpAudioAnalysis.get(buf); if (!job) return 'new'; const r = job.result;
 return (job.error || '') + '|' + (job.wait || '') + '|' + (r ? 1 : 0) + '|' + Math.round((job.progress || 0) * 100) + '|' + (r?.key?.name || '') + '|' + (r ? Math.round(r.bpm || 0) : '') + '|' + hmpCoverSig() + '|' + (job.rev || 0) + '|' + (job.vw?.items ? Math.floor((performance.now() - job.vw.t0) / 30) : '');
}
// Chord/key/BPM overlay. t is the smooth view time; every x is X(s) = w - (t - s) * pps, the same continuous time mapping
// as the spectrogram image, so the chord boxes, names and beat ticks scroll rigidly with it.
// Display rules for chords: the header always shows the chord at t (never skipped; if it would collide with the HUD text
// it is moved right of it); a chord box narrower than its name gets a shorter label (root only, smaller font) and a box
// too narrow for any label is still drawn as a mark, so no chord change is ever invisible.
function hmpAudioAnalysisFrame(t, midiJob, canvas=$('spectrum'), view=spectrum) {
 const buf = player.audioBuffer, c = canvas, live = !!midiJob?.live; if ((!buf && !midiJob) || c.hidden || !$('audio-analysis').checked) return;
 const job = midiJob || hmpAudioAnalysis.get(buf) || hmpStartAudioAnalysis(buf, view.tClock ?? t);
 if (!midiJob) hmpAnaFocus(job, view.tClock ?? t); // the analysis follows the playback clock (the view time t differs from it while zoomed)
 const g = c.getContext('2d'), w = c.width, h = c.height; if (!g || w < 120 || h < 80) return;
 const left = view.leftPx(), pw = w - left, ph = h - 26, span = view.span || 10, pps = pw / span, start = t - span, X = s => w - (t - s) * pps, cb = hmpCoverBand(c, w, left), x0 = cb.x0, lim = cb.lim, hud = view.hud || [];
 // Header text: never silently skipped. If it would overlap the HUD text it is shifted right of that text.
 const put = (s, x, y) => { const wd = view.width(g.font, s); for (let n = 0; n < hud.length; n++) { const r = hud.find(r => x < r[2] && x + wd > r[0] && y - 9 < r[3] && y + 9 > r[1]); if (!r) break; x = r[2] + 6; } g.fillText(s, x, y); return x + wd; };
 g.save(); g.textBaseline = 'middle'; g.fillStyle = '#000c'; g.fillRect(left, 0, pw, 24); g.font = '12px Arial'; g.fillStyle = '#ddd';
 if (job.error) { put('Chord/key/BPM analysis failed: ' + job.error, x0, 12); g.restore(); return; }
 const prog = 'partial' in job, vw = prog ? hmpAnaView(job) : null, r = prog ? vw?.cur : job.result;
 if (!r) { put(job.wait || 'Analyzing chords · key · BPM… ' + Math.round(job.progress * 100) + '%', x0, 12); g.restore(); return; }
 // A progressive analysis shows its provisional result (the analysed spans only; key/BPM refine later) until the final one arrives.
 // fin: final or non-progressive. morph: the interpolated list while the previous chords move over to a new result.
 const fin = !prog || r === job.result, morph = vw?.items ? vw.list : null, L = morph || r.chords, NL = r.chords, tp = view.tClock ?? t, ni = hmpChordAt(NL, tp); // tp: the playback position (t is the view time, which moves while dragging)
 let i = -1, cur;
 if (morph) { let ba = -1; for (let k = 0; k < L.length; k++) { const c = L[k]; if (c.start <= tp + 1e-6 && tp < c.end && c.al > ba) { ba = c.al; i = k; } } cur = L[i]; }
 else { i = hmpChordAt(L, tp); cur = L[i]; if (!fin && cur && tp > cur.end + 1e-3) cur = null; }
 const head = (r.key?.name ? 'Key ' + r.key.name : '') + (r.bpm ? ' · ' + Math.round(r.bpm) + ' BPM' : '');
 let x = put(head, x0, 12);
 if (!fin) { g.fillStyle = '#888'; x = put(' …', x, 12); }
 x += 20;
 if (cur) { g.font = 'bold 16px Arial'; g.fillStyle = '#ffe066'; x = put(hmpNoChord(cur.name) ? '—' : cur.name, x, 12) + 14; }
 else if (!fin) { g.font = '12px Arial'; g.fillStyle = '#777'; x = put('analysing…', x, 12) + 14; }
 g.font = '12px Arial'; g.fillStyle = '#aaa';
 const nc = NL[ni] && (fin || tp <= NL[ni].end + 1e-3) ? NL[ni] : null; let pe = nc ? nc.end : tp;
 for (let k = ni + 1, shown = 0; k < NL.length && shown < 4 && x < lim; k++) {
  const ch = NL[k]; if (!fin && ch.start > pe + .05) break; pe = ch.end; // the next-chord labels stop at the first unanalysed gap
  const label = '→ ' + (hmpNoChord(ch.name) ? '—' : ch.name) + (shown ? '' : ' ' + Math.max(0, ch.start - tp).toFixed(1) + 's'), lw = view.width(g.font, label);
  if (cb.on && x + lw > lim) break; x = put(label, x, 12) + 10; shown++;
 }
 if (!fin) { const s = 'analysing ' + Math.min(99, Math.round(job.progress / .9 * 100)) + '%'; g.font = '11px Arial'; g.fillStyle = '#6f7686'; const ax = lim - view.width(g.font, s); if (ax > x + 6) put(s, ax, 12); }
 const ly = ph - 18; g.fillStyle = '#000c'; g.fillRect(left, ly, pw, 18);
 if (!fin) { // spans that are not analysed yet: a very faint fill, and a small label when the span is wide enough
  const gap = (s0, s1) => { const a = Math.max(left, X(s0)), b = Math.min(w, X(s1)); if (b - a < 1) return; g.fillStyle = '#ffffff0c'; g.fillRect(a, ly + 1, b - a, 16);
   if (b - a >= 90 && X(s0) >= left) { g.font = '10px Arial'; g.fillStyle = '#7a8296'; view.label(g, 'analysing…', X(s0) + 6, ly + 9, 'left'); } };
  let cursor = Math.max(0, start); for (let k = Math.max(0, hmpChordAt(NL, start)); k < NL.length; k++) { const ch = NL[k]; if (ch.end <= start) continue; if (ch.start > t) break; if (ch.start > cursor + 1e-3) gap(cursor, ch.start); cursor = Math.max(cursor, ch.end); }
  if (cursor < t - 1e-3) gap(cursor, t);
 }
 g.font = '11px Arial';
 const box = ch => {
  const a = Math.max(left, X(ch.start)), b = Math.min(w, X(ch.end)), bw = b - a; if (bw <= 0) return;
  const on = ch === cur; if (ch.al !== undefined) g.globalAlpha = ch.al;
  if (bw >= 3) { g.fillStyle = on ? '#5a4a10' : '#1d2b45'; g.fillRect(a + 1, ly + 1, bw - 2, 16); }
  else { g.fillStyle = on ? '#c9a62a' : '#5b7fc7'; g.fillRect(a, ly + 1, Math.max(1, bw), 16); } // too narrow for a box: a visible mark
  if (!hmpNoChord(ch.name) && bw >= 8) for (const [f, s] of [['11px Arial', ch.name], ['11px Arial', hmpChordRoot(ch.name)], ['9px Arial', ch.name], ['9px Arial', hmpChordRoot(ch.name)], ['8px Arial', hmpChordRoot(ch.name)]]) {
   if (view.width(f, s) > bw - 6) continue; g.font = f; g.fillStyle = '#fff'; view.label(g, s, a + 4, ly + 9, 'left'); break; }
  g.globalAlpha = 1;
 };
 if (morph) { for (let k = 0; k < L.length; k++) { const ch = L[k]; if (ch.start > t || ch.end < start) continue; box(ch); } }
 else for (let k = Math.max(0, hmpChordAt(L, start)); k < L.length; k++) { const ch = L[k]; if (ch.start > t) break; if (ch.end < start) continue; box(ch); }
 g.fillStyle = '#ffffffb0'; const bs = r.beats; let lo = 0, hi = bs.length; while (lo < hi) { const m = (lo + hi) >> 1; if (bs[m] < start) lo = m + 1; else hi = m; }
 for (let k = lo; k < bs.length && bs[k] <= t; k++) g.fillRect(X(bs[k]) - .5, ly - 4, 1, 4);
 g.restore();
}
// MIDI "Spectrogram" graphic mode: the mp3 Spectrogram view applied to the MIDI's rendered PCM
// (player.pcmJob), so it matches an mp3/WAV of the same render and does not depend on volume or
// effects. The chord/key/tempo header and strip use the MIDI's own chords (see hmpMidiChordJob). Feeding is incremental and rate-limited (no long main-thread work).
const hmpMidiSpec={session:null,job:null,worker:null,base:0,cursor:0,t:0};
function hmpMidiSpectrumMode(){return !hmpVideoPromoting&&!player.audioBuffer&&!player.video&&!player.segmentedMedia&&!!player.song&&$('graphic-mode').value==='spectrogram';}
function hmpMidiSpectrumEnsurePCM(){
 const song=player.song,s=hmpMidiSpec;if(!song?.streaming||player.audioBuffer||player.video||player.output||!synth.font||activeConversion||player.playing||player.starting||player.liveStream)return;
 const j=player.pcmJob;if(j&&!j.closed)return;
 // At most one attempt per song every 5 s, so a failing render cannot loop.
 const now=performance.now();if(s.trySong===song&&now-s.tryAt<5000)return;s.trySong=song;s.tryAt=now;
 try{player.prepareProgressivePCM(song,{speculative:true}).initPromise.catch(e=>{if(e.name!=='AbortError')error(e);});}catch(e){error(e);}
}
function hmpMidiPCMReady(j){return !!j&&!j.closed&&j.reusable&&(!!j.samples||!!j.file&&typeof j.readFrames==='function');}
function hmpMidiSpectrumStop(){const s=hmpMidiSpec;if(s.session&&spectrum.session===s.session)spectrum.reset();s.session=s.job=s.worker=null;}
function hmpMidiWaveSource(j){
 let src=hmpWaveAdapters.get(j);if(src)return src;
 const rate=j.rate/(j.speed||1),channels=j.stride||1,frames=j.fullTotal||j.total;
 src={rate,channels,frames,duration:frames/rate,decodeRate:j.rate,async decode(first,count){
  const at=j.reverse?frames-first-count:first,rel=at-j.startOffset;
  if(j.closed)throw Error('MIDI PCM range is not ready');
  if(!j.reverse&&j.fullSamples&&at>=0&&at+count<=Math.min(j.startOffset,j.prefixReady||0)){
   return Array.from({length:channels},(_,c)=>Float32Array.from({length:count},(_,i)=>j.fullSamples[(at+i)*channels+c]));
  }
  if(rel<0||rel+count>j.ready)throw Error('MIDI PCM range is not ready');
  const planes=j.readFrames?await j.readFrames(rel,count):Array.from({length:channels},(_,c)=>Float32Array.from({length:count},(_,i)=>j.samples[(rel+i)*channels+c]));
  if(j.reverse)for(const p of planes)p.reverse();return planes;
 }};hmpWaveAdapters.set(j,src);return src;
}
function hmpMidiSpectrumFeed(t){
 const s=hmpMidiSpec,j=player.pcmJob;if(!hmpMidiPCMReady(j)){if(s.session)hmpMidiSpectrumStop();return;}
 const src=hmpMidiWaveSource(j),rate=j.rate,speed=j.speed||1,stride=j.stride||1,full=src.frames,abs=x=>Math.max(0,Math.min(full,Math.floor(x/speed*rate)));
 spectrum.setWaveSource(src);
 if(!j.automated&&hmpSeekSpectrumPump(src,t))return;
 const from=abs(Math.max(0,t-spectrum.span));
 // Retain forward-oriented history during reverse playback. Refill only when the visible
 // interval reaches the start of the retained range, rather than restarting every frame.
 const reverse=!!j.reverse, fine=spectrum.sampleDetail(),need=s.session!==spectrum.session||!s.session||s.job!==j||s.worker!==spectrum.worker||(!fine&&(Math.abs(t-s.t)>Math.max(.15,spectrum.span)||(!reverse&&(t<s.t-.05||abs(t)-s.cursor>rate*spectrum.span))||(reverse&&from<s.base-Math.max(1,rate*.5))))||s.wasFine&&!fine;
 if(need){
  const base=reverse?Math.max(0,from-Math.ceil(rate*1.5)):from;
  spectrum.start(rate,stride,base/rate*speed,speed,s.job!==j||!s.session);
  s.session=spectrum.session;s.job=j;s.worker=spectrum.worker;s.base=s.cursor=base;s.diskEpoch=(s.diskEpoch||0)+1;s.diskBusy=false;
 }
 s.t=t;s.wasFine=fine;
 if(fine)return;
 const target=Math.min(full,abs(t+.3));
 if(s.diskBusy||s.cursor>=target||!spectrum.worker||spectrum.pending>=2)return;
 const available=j.reverse?full:j.startOffset+j.ready;
 const count=Math.min(4096,target-s.cursor,available-s.cursor);
 if(count<=0)return;
 if(!j.reverse&&s.cursor<j.startOffset){s.cursor=j.startOffset;s.base=s.cursor;spectrum.start(rate,stride,s.base/rate*speed,speed,false);s.session=spectrum.session;s.worker=spectrum.worker;return;}
 const ep=s.diskEpoch,at=s.cursor,session=s.session,w=s.worker;s.diskBusy=true;
 src.decode(at,count).then(planes=>{if(s.diskEpoch===ep&&s.job===j&&s.session===session&&spectrum.session===session&&spectrum.worker===w){spectrum.feed(planes,at-s.base);s.cursor=at+count;}}).catch(e=>{if(s.diskEpoch===ep&&s.job===j&&!j.closed)console.warn('Spectrum PCM read:',e);}).finally(()=>{if(s.diskEpoch===ep)s.diskBusy=false;});
}
// Chords, key and tempo for MIDI come from the MIDI itself: the Sheet view's chord symbols
// (sheet-worker measure pass; chordsOnly skips page rendering). Cached per file in the small store
// (midiChords) and filled from any prepared score. No audio analysis runs for MIDI.
const hmpMidiChords=new Map();
function hmpMidiKeyName(k,minor){const tonic=((k*7+(minor?9:0))%12+12)%12,names=k<0?['C','Db','D','Eb','E','F','Gb','G','Ab','A','Bb','B']:['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'];return names[tonic]+(minor?' minor':' major');}
// Track -> the audio-analysis result shape (song seconds). Two chord names = first/second half of the bar.
function hmpMidiChordResult(track,duration,reverse){
 const chords=[],beats=[],add=(start,end,name)=>{if(!(end>start))return;const p=chords[chords.length-1];if(p&&p.name===name&&Math.abs(p.end-start)<1e-6)p.end=end;else chords.push({start,end,name});};
 for(const [s,e,c,,,,num,,cuts] of track){const names=c&&c.length?c:['N'];const step=(e-s)/names.length,at=h=>cuts&&cuts.length===names.length?s+cuts[h]*(e-s):s+h*step;names.forEach((n,h)=>add(at(h),h+1<names.length?at(h+1):e,n));const nb=Math.max(1,num||4);for(let b=0;b<nb;b++)beats.push(s+b*(e-s)/nb);}
 const r={chords,beats,bars:track,key:{name:''},bpm:0,duration};
 if(!reverse)return r;
 const D=duration;return {...r,chords:chords.map(c=>({start:D-c.end,end:D-c.start,name:c.name})).reverse(),beats:beats.map(b=>D-b).reverse(),reverse:true};
}
function hmpMidiChordJob(song){
 const file=(original||song)?.file;if(!file)return {wait:'Chords · key · tempo unavailable'};
 let job=hmpMidiChords.get(file);if(job)return job;
 job={progress:0,result:null,error:null,track:null};hmpMidiChords.set(file,job);
 (async()=>{const thr=readNotationThreshold();let track=null;if(hmpSheetTooBig(song))throw Error('Chords, key and tempo are shown for pieces up to 24 hours and 2 GB.');
  const small=await hmpSmallGet(file).catch(()=>null);if(small?.midiChords?.v===2&&small.midiChords.threshold===thr)track=small.midiChords.track;
  if(!track){const warm=hmpPrepared.get(file)?.score;if(warm?.threshold===thr&&warm.result?.chordTrack)track=warm.result.chordTrack;}
  if(!track&&sheet.song?.file===file&&sheet.task){try{await sheet.task;}catch{}}
  if(!track){const s=hmpPrepared.get(file)?.score||await hmpScoreGet(file);if(s?.threshold===thr&&s.result?.chordTrack)track=s.result.chordTrack;}
  if(!track){const wasm=await (await embeddedFetch("wasm/core.wasm")).arrayBuffer(),c=new mev_client_js_1.MevClient(makeWorker('sheet-worker.js'));
   try{({result:{chordTrack:track}}=await c.request('prepare',{file,wasm,rate:song.clockRate||44100,duration:song.duration,scoreOptions:{chords:true,chordsOnly:true,notationThreshold:thr}},p=>{job.progress=p.progress;}));}finally{c.close();}
   hmpSmallPut(file,{midiChords:{v:1,threshold:thr,track}});}
  job.track=track;job.result=hmpMidiChordResult(track,song.duration,false);
 })().catch(e=>{job.error=String(e&&e.message||e);if(hmpMidiChords.get(file)===job)setTimeout(()=>{if(hmpMidiChords.get(file)===job)hmpMidiChords.delete(file);},5000);});
 return job;
}
// Header for the current position: key and tempo of the bar at t; tempo as heard (x playback speed).
function hmpMidiChordFrameJob(t){
 const song=player.song;if(!song)return {wait:' '};const job=hmpMidiChordJob(song);
 if(job.error)return job;if(!job.result)return {wait:'Finding chords · key · tempo in the MIDI… '+Math.round(job.progress*100)+'%'};
 let r=job.result;
 const bars=job.track,st=t;let lo=0,hi=bars.length-1;while(lo<hi){const m=(lo+hi+1)>>1;if(bars[m][0]<=st)lo=m;else hi=m-1;}
 const bar=bars[lo];if(bar){r.key.name=hmpMidiKeyName(bar[3],!!bar[4]);r.bpm=bar[5]*(player.speed||1);}
 return {result:r};
}
function hmpMidiSpectrumFrame(t){
 hmpMidiSpectrumEnsurePCM();const j=player.pcmJob;
 if(j?.automated&&hmpMidiPCMReady(j)){
   if(!player.playing&&!player.starting)j.previewPosition?.(t);
   const T=j.outputTime;hmpMidiSpectrumFeed(T);const mj={wait:'MIDI automation · output PCM time (score uses original time)'};
   if(spectrum.draw(T,j.rate,hmpAnalysisSig(mj)))hmpAudioAnalysisFrame(spectrum.Tv,mj);return;
 }
 hmpMidiSpectrumFeed(hmpDisplayTime(t));
 {const T=hmpDisplayTime(spectrum.sampleDetail()?t:hmpClk.T),mj=hmpMidiChordFrameJob(T);if(spectrum.draw(T,player.pcmJob?.rate||+$('rate').value||44100,hmpAnalysisSig(mj)))hmpAudioAnalysisFrame(spectrum.Tv,mj);}
}
// MR making (vocal removal) with HT-Demucs, offered for download only. The File menu item appears only
// while an audio file is playing and Demucs found vocals in three short excerpts of it.
const HMP_MR_WORKER=String.raw`// HMP MR maker worker. HT-Demucs (MIT, Meta AI), 21-piece mixed-precision ONNX export by monteslu (MIT).
// Pre/post-processing follows timcsy/demucs-web (MIT): STFT 4096/1024, 343980-sample segments, 25% overlap.
// Native WebGPU EP for pieces 1..20; piece 0 (fp16-fragile input normalization) runs on the WASM CPU EP.
const SR=44100,NFFT=4096,HOP=1024,SEG=343980,BINS=2048,FRAMES=336,OVERLAP=.25;
let ort=null,sessions=null,manifest=null;
self.onmessage=async e=>{const {id,type,payload}=e.data;
 const progress=(p,stage)=>postMessage({id,progress:p,stage});
 try{let result,transfer=[];
  if(type==='init'){await init(payload,progress);result=true;}
  else if(type==='detect'){result=[];for(const ex of payload.excerpts){const r=await separate(ex.left,ex.right,null,true);result.push(r);}}
  else if(type==='separate'){const r=await separate(payload.left,payload.right,progress,false);result=r;transfer=[r.mr[0].buffer,r.mr[1].buffer,r.vocals[0].buffer,r.vocals[1].buffer];}
  postMessage({id,ok:true,result},transfer);
 }catch(err){postMessage({id,ok:false,error:String(err&&err.message||err)});}};
async function init({files,models,manifest:m},progress){
 if(sessions)return;
 const names=['ort.webgpu.min.mjs','ort-wasm-simd-threaded.asyncify.mjs','ort-wasm-simd-threaded.asyncify.wasm'];
 if(names.some(n=>!(files&&files[n] instanceof Blob)))throw Error('Missing ONNX Runtime Web files');
 if(!navigator.gpu)throw Error('WebGPU is required (navigator.gpu unavailable)');
 const adapter=await navigator.gpu.requestAdapter({powerPreference:'high-performance'});
 if(!adapter)throw Error('WebGPU is required (no GPU adapter)');
 if(!adapter.features.has('shader-f16'))throw Error('This GPU/browser lacks WebGPU shader-f16, required by the MR model');
 const url=(f,type)=>URL.createObjectURL(new Blob([f],{type}));
 ort=await import(url(files[names[0]],'text/javascript'));
 ort.env.logLevel='error';ort.env.wasm.numThreads=globalThis.crossOriginIsolated?Math.max(1,Math.min(4,Math.floor((navigator.hardwareConcurrency||2)/2))):1;ort.env.wasm.proxy=false;
 ort.env.wasm.wasmPaths={mjs:url(files[names[1]],'text/javascript'),wasm:url(files[names[2]],'application/wasm')};
 manifest=m;const list=[];
 for(let i=0;i<m.pieces.length;i++){progress((i+1)/m.pieces.length,'Preparing MR model '+(i+1)+'/'+m.pieces.length);
  list.push(await ort.InferenceSession.create(new Uint8Array(models[m.pieces[i].file]),{executionProviders:[i===0?'wasm':'webgpu'],graphOptimizationLevel:'all',
   preferredOutputLocation:i===0||i===m.pieces.length-1?'cpu':'gpu-buffer'}));}
 sessions=list;}
const T=(()=>{const n=NFFT,cs=new Float64Array(n/2),sn=new Float64Array(n/2),rev=new Uint32Array(n),win=new Float64Array(n);
 for(let i=0;i<n/2;i++){cs[i]=Math.cos(2*Math.PI*i/n);sn[i]=Math.sin(2*Math.PI*i/n);}
 for(let i=0,j=0;i<n;i++){rev[i]=j;let b=n>>1;while(b&&(j&b)){j^=b;b>>=1;}j^=b;}
 for(let i=0;i<n;i++)win[i]=.5*(1-Math.cos(2*Math.PI*i/n));return {cs,sn,rev,win,re:new Float64Array(n),im:new Float64Array(n)};})();
function fft(inverse){HmpFft.fft(T.re,T.im,inverse);if(inverse){const n=NFFT,re=T.re,im=T.im;for(let i=0;i<n;i++){re[i]/=n;im[i]/=n;}}}   // the one FFT: hmp-fft.js (imported by the blob prefix)
function reflectPad(x,l,r){const n=x.length,o=new Float32Array(l+n+r);for(let i=0;i<l;i++)o[i]=x[Math.min(l-i,n-1)];o.set(x,l);for(let i=0;i<r;i++)o[l+n+i]=x[Math.max(0,n-2-i)];return o;}
function specInput(L,R){const pad=Math.floor(HOP/2)*3,le=Math.ceil(SEG/HOP),padR=pad+le*HOP-SEG,out=new Float32Array(4*BINS*FRAMES),scale=1/Math.sqrt(NFFT);
 [L,R].forEach((ch,c)=>{const x=reflectPad(reflectPad(ch,pad,padR),NFFT/2,NFFT/2);
  for(let f=0;f<FRAMES;f++){const st=(f+2)*HOP;for(let i=0;i<NFFT;i++){T.re[i]=x[st+i]*T.win[i];T.im[i]=0;}fft(false);
   for(let b=0;b<BINS;b++){out[(2*c)*BINS*FRAMES+b*FRAMES+f]=T.re[b]*scale;out[(2*c+1)*BINS*FRAMES+b*FRAMES+f]=T.im[b]*scale;}}});
 return out;}
function ispec(x,track,c,out){const pf=FRAMES+4,len=(pf-1)*HOP+NFFT,acc=new Float64Array(len),ws=new Float64Array(len),scale=Math.sqrt(NFFT);
 const base=track*4*BINS*FRAMES,reB=base+(2*c)*BINS*FRAMES,imB=base+(2*c+1)*BINS*FRAMES;
 for(let p=0;p<pf;p++){const f=p-2;T.re.fill(0);T.im.fill(0);
  if(f>=0&&f<FRAMES)for(let b=0;b<BINS;b++){T.re[b]=x[reB+b*FRAMES+f];T.im[b]=x[imB+b*FRAMES+f];}
  for(let k=1;k<BINS;k++){T.re[NFFT-k]=T.re[k];T.im[NFFT-k]=-T.im[k];}
  fft(true);const st=p*HOP;for(let i=0;i<NFFT;i++){acc[st+i]+=T.re[i]*T.win[i]*scale;ws[st+i]+=T.win[i]*T.win[i];}}
 const off=NFFT/2+Math.floor(HOP/2)*3;for(let i=0;i<SEG;i++){const j=off+i;out[i]=ws[j]>1e-8?acc[j]/ws[j]:0;}}
async function runSegment(L,R){
 const mix=new Float32Array(2*SEG);mix.set(L,0);mix.set(R,SEG);
 const pool={mix:new ort.Tensor('float32',mix,[1,2,SEG]),mag:new ort.Tensor('float32',specInput(L,R),[1,4,BINS,FRAMES])};
 for(let i=0;i<sessions.length;i++){const p=manifest.pieces[i],inp={};for(const k of p.inputs)inp[k]=pool[k];
  const out=await sessions[i].run(inp);
  for(const k of p.inputs)if(k!=='mix'&&k!=='mag'&&!manifest.pieces.slice(i+1).some(q=>q.inputs.includes(k))){pool[k].dispose&&pool[k].dispose();delete pool[k];}
  Object.assign(pool,out);}
 const get=async t=>t.location==='gpu-buffer'?await t.getData():t.data;
 const xf=await get(pool[manifest.outputs.freq]),xt=await get(pool[manifest.outputs.time]);
 for(const k in pool)pool[k].dispose&&pool[k].dispose();
 return {xf,xt};}
async function separate(left,right,progress,measureOnly){
 if(!sessions)throw Error('MR model not loaded');
 const total=left.length,stride=Math.floor(SEG*(1-OVERLAP)),nseg=Math.max(1,Math.ceil(Math.max(0,total-SEG)/stride)+1);
 const mr=measureOnly?null:[new Float32Array(total),new Float32Array(total)],voc=measureOnly?null:[new Float32Array(total),new Float32Array(total)],wsum=measureOnly?null:new Float32Array(total);
 const tmp=new Float32Array(SEG);let seg=0,ve=0,me=0;
 for(let start=0;start<total;start+=stride){const end=Math.min(start+SEG,total),n=end-start;
  const L=new Float32Array(SEG),R=new Float32Array(SEG);L.set(left.subarray(start,end));R.set(right.subarray(start,end));
  const {xf,xt}=await runSegment(L,R);
  const w=new Float32Array(n);for(let i=0;i<n;i++)w[i]=Math.min(1,i/(stride*.5),(n-i)/(stride*.5));
  for(let t=0;t<4;t++)for(let c=0;c<2;c++){ispec(xf,t,c,tmp);const tb=(t*2+c)*SEG;
   if(measureOnly){if(t===3)for(let i=0;i<n;i++){const v=xt[tb+i]+tmp[i];ve+=v*v;}continue;}
   const dst=t===3?voc[c]:mr[c];for(let i=0;i<n;i++)dst[start+i]+=(xt[tb+i]+tmp[i])*w[i];}
  if(measureOnly){for(let i=0;i<n;i++)me+=L[i]*L[i]+R[i]*R[i];}
  else for(let i=0;i<n;i++)wsum[start+i]+=w[i];
  seg++;progress&&progress(seg/nseg,'Separating vocals '+seg+'/'+nseg);
  if(end>=total)break;}
 if(measureOnly)return {vocalDb:me>1e-9?10*Math.log10(Math.max(ve,1e-12)/me):-120,mixRms:Math.sqrt(me/(2*total))};
 for(let i=0;i<total;i++)if(wsum[i]>0){const d=wsum[i];mr[0][i]/=d;mr[1][i]/=d;voc[0][i]/=d;voc[1][i]/=d;}
 return {mr,vocals:voc};}
`;
const HMP_MR_FILES={"htdemucs_p00.onnx":"dc981b294afd05180890334d7a1994bd01af049c828634f5e9589c996baf9342","htdemucs_p01.onnx":"a3dbe16bfa14cc438bc9906e7949658794d4df8a23260815d4ebc7bbaa0e2cba","htdemucs_p02.onnx":"2dd65ec05b6d1b3eba32394b7c39c3081d7086542373a5011e01a414b4f8504e","htdemucs_p03.onnx":"e306ad650ef8f41c34f5c68b0f25fbc2d9944ebecc810dddfd00e96f9370bf82","htdemucs_p04.onnx":"b67b06ddbacdce6d25f3c2390018b1c3cac81124e85e99abeaab223b7a5ea4bd","htdemucs_p05.onnx":"72800f59b4897a8d4768ae89a60712c24c3b35528348b6d3298a53cceed1df2a","htdemucs_p06.onnx":"3a13a16ba15a5a6b1afb99597ab4dc72333d002d634964017244b46fec14be7d","htdemucs_p07.onnx":"745602c473ea3887e483fd2ced4ed191356294c9591d0cf595c9cf048c81ebf1","htdemucs_p08.onnx":"9885a20cd42090b0033c2dc9be4f236b15e930896d0040caf684f0600402e0a0","htdemucs_p09.onnx":"c477f4ce84e2a936effab2a2c6260dba42a4062e02fddeb5f18afe1d2c757615","htdemucs_p10.onnx":"56cc39a9bb812a5cd4daefe0a0d903dc7b752866d88694b4e7063dcf764a6060","htdemucs_p11.onnx":"6bbb50b8afe31ea1dce6c9c2a5025d5dd35a05331841eeeade983ac443b21e09","htdemucs_p12.onnx":"857583f4618a255f675cb146aef3276cf3aca682a0df34c05c2913ef6197ed50","htdemucs_p13.onnx":"a72774f04ee131596066c9768f430f8671e85635a44b56972310e368a3a5f71b","htdemucs_p14.onnx":"90542229d4662c01e428282838d1b39b840dfce7f2081a4ac5157e7b6fd3b6e3","htdemucs_p15.onnx":"e46d3a24d84627ed85b13328a07e2717a9ddfdfb7fe8e318739d08db022b97c3","htdemucs_p16.onnx":"1f4acdec85a277613cc7929d4f51601ce0a58bee5f77034f437192b7a8db0d66","htdemucs_p17.onnx":"396a306a69ab388eb4b6773106c10862bb3249808109144c2d8e9b49c1d28988","htdemucs_p18.onnx":"488d9cb2672cb1211a719a9170c76eef1cf1d278d832f8a756ce4cfa85836346","htdemucs_p19.onnx":"331d197571f917b752416592b3cc776ede027a87258adf461d65bfd5753db327","htdemucs_p20.onnx":"b7acdfcda80ca8d1f23768af12ec8b93d5b46d5f3918629859380ee5d864777e"};
const hmpMR={worker:null,ready:null,seq:0,pending:new Map(),detect:new WeakMap(),detecting:false,job:null,unsupported:null,urls:[]};
try{$('mr-detect').checked=localStorage.getItem('hmp.mrDetect')!=='false';}catch{}
$('mr-detect').addEventListener('change',e=>{try{localStorage.setItem('hmp.mrDetect',String(e.target.checked));}catch{}});
const hmpSha=async buf=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',buf))].map(b=>b.toString(16).padStart(2,'0')).join('');
function hmpMRReset(){hmpMR.worker?.terminate();hmpMR.worker=null;hmpMR.ready=null;for(const p of hmpMR.pending.values())p.reject(Error('MR cancelled'));hmpMR.pending.clear();}
function hmpMRWorker(){if(hmpMR.worker)return hmpMR.worker;const url=URL.createObjectURL(new Blob(['self.__hmpBase='+JSON.stringify(new URL('./',location.href).href)+';importScripts(self.__hmpBase+"hmp-fft.js?v=d5e19c29");',HMP_MR_WORKER],{type:'text/javascript'})),w=hmpMR.worker=new Worker(url);URL.revokeObjectURL(url);
 w.onmessage=e=>{const d=e.data,p=hmpMR.pending.get(d.id);if(!p)return;if('progress' in d){p.onProgress?.(d.progress,d.stage);return;}hmpMR.pending.delete(d.id);d.ok?p.resolve(d.result):p.reject(Error(d.error));};
 w.onerror=e=>{const err=Error(e.message||'MR worker failed');for(const p of hmpMR.pending.values())p.reject(err);hmpMR.pending.clear();hmpMR.worker=null;hmpMR.ready=null;w.terminate();};
 return w;}
function hmpMRRequest(type,payload,transfer=[],onProgress){const w=hmpMRWorker(),id=++hmpMR.seq;return new Promise((resolve,reject)=>{hmpMR.pending.set(id,{resolve,reject,onProgress});w.postMessage({id,type,payload},transfer);});}
async function hmpMRModels(onProgress){
 const manifest=await (await (globalThis.hmpFetchAsset?hmpFetchAsset('assets/demucs/htdemucs_split_manifest.json'):fetch(hmpAssetUrl('assets/demucs/htdemucs_split_manifest.json')))).json();let cache=null;try{cache=await caches.open('hmp-demucs-v1');}catch{}
 const models={};let i=0;
 for(const p of manifest.pieces){const u=hmpAssetUrl('assets/demucs/'+p.file);let buf=null;
  try{const hit=cache&&await cache.match(u);if(hit){buf=await hit.arrayBuffer();if(await hmpSha(buf)!==HMP_MR_FILES[p.file])buf=null;}}catch{buf=null;}
  if(!buf){const r=await (globalThis.hmpFetchAsset?hmpFetchAsset('assets/demucs/'+p.file):fetch(u));if(!r.ok)throw Error('MR model file missing: '+p.file+' (HTTP '+r.status+')');buf=await r.arrayBuffer();
   if(await hmpSha(buf)!==HMP_MR_FILES[p.file])throw Error('MR model file is corrupted: '+p.file);try{await cache?.put(u,new Response(buf.slice(0)));}catch{}}
  models[p.file]=buf;onProgress?.(++i/manifest.pieces.length,'Loading MR model (126 MB, downloaded once) '+i+'/'+manifest.pieces.length);}
 return {manifest,models};}
function hmpMRInit(onProgress){
 if(!hmpMR.ready){const ready=hmpMR.ready=(async()=>{const files=await require('./ort-local.js').getLocalOrt(undefined,'native');const {manifest,models}=await hmpMRModels(onProgress);
  await hmpMRRequest('init',{files,models,manifest},Object.values(models),onProgress);})();ready.catch(()=>{if(hmpMR.ready===ready)hmpMR.ready=null;});}
 return hmpMR.ready;}
async function hmpStereo44k(buf,from=0,len=buf.length){
 if(buf.sampleRate===44100){const a=buf.getChannelData(0),b=buf.numberOfChannels>1?buf.getChannelData(1):a;return [a.slice(from,from+len),b.slice(from,from+len)];}
 const oc=new OfflineAudioContext(2,Math.max(1,Math.ceil(len*44100/buf.sampleRate)),44100),src=oc.createBufferSource();src.buffer=buf;src.connect(oc.destination);src.start(0,from/buf.sampleRate,len/buf.sampleRate);
 const r=await oc.startRendering();return [r.getChannelData(0),r.getChannelData(1)];}
async function hmpMRDetect(buf){const st={state:'pending'};hmpMR.detect.set(buf,st);hmpMR.detecting=true;
 try{await hmpMRInit();const len=Math.min(buf.length,Math.round(343980*buf.sampleRate/44100));
  const pos=buf.length<=len*1.5?[0]:[.25,.5,.75].map(p=>Math.floor((buf.length-len)*p)),excerpts=[];
  for(const p of pos){await new Promise(r=>setTimeout(r,0));const [left,right]=await hmpStereo44k(buf,p,len);excerpts.push({left,right});}
  const r=await hmpMRRequest('detect',{excerpts},excerpts.flatMap(e=>[e.left.buffer,e.right.buffer]));
  st.db=Math.max(...r.map(x=>x.vocalDb));st.state=st.db>=-20?'yes':'no';}
 catch(e){st.state='error';st.error=e.message;console.warn('Vocal detection unavailable:',e.message);if(/WebGPU|shader-f16|ONNX Runtime/.test(e.message))hmpMR.unsupported=e.message;}
 finally{hmpMR.detecting=false;}}
function hmpMRTick(){const buf=player.audioBuffer,btn=$('make-mr');
 if(!buf&&player.segmentedMedia?.ai&&!player.segmentedMedia.video&&!hmpMR.unsupported){const t='Make MR of the current part…',dis=!!hmpMR.job;if(btn.hidden)btn.hidden=false;if(btn.disabled!==dis)btn.disabled=dis;if(btn.textContent!==t)btn.textContent=t;return;}
 const d=buf&&!player.video?hmpMR.detect.get(buf):null,state=d?.state==='yes'||d?.state==='pending'?d.state:'';
 const show=!!state,dis=state==='pending',txt=dis?'Checking for vocals…':'Make MR (remove vocals)…';
 if(btn.hidden===show)btn.hidden=!show;if(btn.disabled!==dis)btn.disabled=dis;if(btn.textContent!==txt)btn.textContent=txt;}
const hmpMRMenu=$('make-mr').closest('details');
function hmpMRMenuOpen(){const buf=player.audioBuffer;
 if(buf&&!player.video&&!hmpMR.detect.get(buf)&&!hmpMR.detecting&&!hmpMR.unsupported&&!hmpMR.job&&$('mr-detect').checked)
  hmpMRDetect(buf).finally(()=>{hmpMRTick();if(hmpMRMenu?.open&&player.audioBuffer!==buf)hmpMRMenuOpen();});
 hmpMRTick();}
hmpMRMenu?.addEventListener('toggle',()=>{if(hmpMRMenu.open)hmpMRMenuOpen();});
setInterval(hmpMRTick,700);
function hmpWav16(chs,rate){const n=chs[0].length,c=chs.length,b=new ArrayBuffer(44+n*c*2),d=new DataView(b),hdr=HmpWavHeader.make({frames:n,rate,channels:c,bits:16});
 new Uint8Array(b).set(hdr);
 const o=new Int16Array(b,44);for(let i=0,k=0;i<n;i++)for(let j=0;j<c;j++,k++){const v=Math.max(-1,Math.min(1,chs[j][i]));o[k]=v<0?v*32768:v*32767;}return new Blob([b],{type:'audio/wav'});}
$('make-mr').onclick=()=>run(async()=>{
 if(typeof closeMenus==='function')closeMenus();const buf=player.audioBuffer;if(!buf)return player.segmentedMedia?.ai?hmpSegMR():undefined;
 const item=playlist.items.find(x=>x.id===playlist.current),base=(item?.file.name||name||'audio').replace(/\.[^.]+$/,'');
 const dlg=$('mr-dialog'),bar=$('mr-progress'),st=$('mr-status'),dl=$('mr-downloads');if(!dlg.open)dlg.show();
 if(hmpMR.job){st.textContent='MR making is already running…';return;}
 for(const u of hmpMR.urls)URL.revokeObjectURL(u);hmpMR.urls=[];dl.replaceChildren();bar.value=0;
 const job=hmpMR.job={cancelled:false};$('mr-cancel').disabled=false;const prog=(p,s)=>{if(hmpMR.job===job){bar.value=p;st.textContent=s;}};
 try{prog(0,'Waiting for vocal check…');while(hmpMR.detecting)await new Promise(r=>setTimeout(r,200));
  await hmpMRInit(prog);prog(0,'Preparing audio…');const [left,right]=await hmpStereo44k(buf);
  const r=await hmpMRRequest('separate',{left,right},[left.buffer,right.buffer],prog);prog(1,'Encoding WAV…');
  for(const [label,data] of [['MR',r.mr],['vocals',r.vocals]]){const blob=hmpWav16(data,44100),a=document.createElement('a'),u=URL.createObjectURL(blob);hmpMR.urls.push(u);
   a.href=u;a.download=base+' ('+label+').wav';a.textContent='Download '+a.download+' — '+hmpFormatSize(blob.size);a.style.display='block';dl.append(a);}
  st.textContent='Done: '+base+' — MR (instrumental) and vocals are ready to download.';}
 catch(e){if(hmpMR.job===job)st.textContent=job.cancelled?'Cancelled.':'MR making failed: '+e.message;}
 finally{if(hmpMR.job===job)hmpMR.job=null;$('mr-cancel').disabled=true;}});
$('mr-cancel').onclick=()=>{player.segmentedMedia?.ai?.cancel();if(hmpMR.job){hmpMR.job.cancelled=true;$('mr-status').textContent='Cancelled.';hmpMRReset();hmpMR.job=null;$('mr-cancel').disabled=true;}};
{const syncIdle=()=>{const n=$('start-note');if(n){const show=($('info').textContent||'').startsWith('Select a media file')&&!hmpVisualSession&&!player.song&&!player.audioBuffer&&!player.video;if(n.hidden===show)n.hidden=!show;$('stage').classList.toggle('idle',show);}};setInterval(syncIdle,500);new MutationObserver(syncIdle).observe($('info'),{childList:true,characterData:true,subtree:true});}
let hmpExitModesPending = null;
function hmpExitEditingModes(options = {}) {
    if (hmpExitModesPending) return hmpExitModesPending;
    hmpExitModesPending = (async () => {
        const editor = $('dlg-media-editor');
        if (editor?.open && !await globalThis.hmpTools?.close?.('media-editor', options)) return false;
        const audioExit = recAudioMode.controls?.exit;
        if (typeof audioExit === 'function' && await audioExit() === false) return false;
        const videoExit = globalThis.HMPRecVideo?.exit;
        if (typeof videoExit === 'function' && await videoExit() === false) return false;
        return true;
    })().finally(() => { hmpExitModesPending = null; });
    return hmpExitModesPending;
}
// Spreadsheet edits live only in memory: ask before anything replaces or closes the sheet.
async function hmpConfirmDiscard() {
    const grid = hmpVisualSession?.container?.querySelector?.('.hsg')?.hmpSheet;
    const textEdits = !!hmpVisualSession?.docEdit?.dirty();
    hmpVisualSession?.docEdit?.flush();
    if (!textEdits && (!grid || !grid.dirty())) return true;
    let dlg = document.getElementById('hmp-discard-dialog');
    if (!dlg) {
        dlg = document.createElement('dialog');
        dlg.id = 'hmp-discard-dialog';
        dlg.innerHTML = '<form method="dialog"><p id="hmp-discard-text">You have edited cells. Save them first?</p><p><button value="save">Save as…</button> <button value="discard">Discard</button> <button value="cancel" autofocus>Cancel</button></p></form>';
        dlg.style.maxWidth = 'min(92vw, 420px)'; dlg.style.padding = '14px 18px';
        document.body.append(dlg);
    }
    dlg.querySelector('#hmp-discard-text').textContent = textEdits ? 'You have edited the text. Save your changes first?' : 'You have edited cells. Save them first?';
    const choice = await new Promise(resolve => {
        dlg.returnValue = 'cancel';
        dlg.addEventListener('close', () => resolve(dlg.returnValue || 'cancel'), { once: true });
        dlg.showModal();
    });
    if (choice === 'discard') return true;
    status(textEdits ? 'Your edited document is still open.' : 'Your edited sheet is still open.');
    if (choice === 'save') $('file-save-as').click();
    return false;
}
async function playEntry(id, autoplay) { if (!await hmpConfirmDiscard()) return; invalidateAudioPrefetch(); const item = playlist.select(id); if (!item)
    return; selectedEntry = id; renderPlaylist();
    if (loadedEntry === id && hmpVisualSession) return;
    if (loadedEntry === id && player.song) {
    await applySubtitle(item);
    if (autoplay && playlist.current === id && loadedEntry === id) {
        player.pause();
        await player.seek(hmpRestartTime());
        await player.play();
    }
    return;
} const loadedOk = await load(item.file); if (!loadedOk) return playlist.current === id ? 'failed' : undefined; if (playlist.current === id) { loadedEntry = id;
    if (hmpVisualSession) return;
    const token = mediaGeneration;
    showMetadata(item.file, token);
    renderBookmarks();
    await applySubtitle(item);
    if (autoplay) {
        if (original && !synth.font)
            await initFont;
        if (token === mediaGeneration && playlist.current === id)
            await player.play();
    }
} }
$('playlistbutton').onclick = () => { renderPlaylist(); const d = $('playlist'); if (!d.open)
    d.show();
else
    d.close(); };
$('playlistplay').onclick = () => run(async () => { if (!await hmpExitEditingModes()) return; await playEntry(selectedEntry ?? playlist.current ?? playlist.items[0]?.id, true); });
for (const [id, direction] of [['playlistup', -1], ['playlistdown', 1]])
    $(id).onclick = () => { const i = playlist.items.findIndex(x => x.id === selectedEntry), target = playlist.items[i + direction]; if (i >= 0 && target) {
        invalidateAudioPrefetch(); playlist.move(selectedEntry, target.id, direction > 0);
        renderPlaylist();
    } };
for (const mode of ['normal', 'shuffle', 'loop'])
    $('playlist' + mode).onchange = () => { invalidateAudioPrefetch(); playlist.setMode(mode); for (const m of ['normal', 'shuffle', 'loop'])
        $('playlist' + m).checked = playlist.mode === m; };
$('playlistrepeat').onchange = e => {invalidateAudioPrefetch();playlist.repeatOne = e.target.checked;};
// ===== HMP central file router: hmpRoute(file) -> {kind, via, ext, file, ...} =====
// kind: midi | sf2 | subtitle | audio | video | image | cad | document | unsupported ; via: ext | sniff.
// Only audio/video are ever sent to FFmpeg. Unknown files are sniffed (first 4 KiB only), never read whole.
const HMP_DOC_EXT=new Set('ai kicad_sch sch kicad_pcb gbr ger gm1 gko gtl gbl gts gbs gto gbo g2 g3 drl xln hmpgerber pdf hwp hwpx doc docx docm dot dotx odt ott rtf txt html fodt xls xlsx xlsm xlt xltx ods ots csv tsv fods ppt pptx pptm pps ppsx odp otp fodp odg otg fodg epub mobi azw azw3 kf8 fb2 fbz cbz cbr cb7 cbt'.split(' '));
const HMP_IMG_EXT=new Set('jpg jpeg png gif webp bmp tif tiff psd psb avif apng ico cur heic heif jxl jp2'.split(' '));
const HMP_KICAD_EXT=new Set('kicad_sch sch kicad_pcb gbr ger gm1 gko gtl gbl gts gbs gto gbo g2 g3 drl xln hmpgerber'.split(' '));
const hmpKiCadInput=document.getElementById('midi');
if(hmpKiCadInput){const extra=[...HMP_KICAD_EXT].map(x=>'.'+x);if(!extra.every(x=>hmpKiCadInput.accept.toLowerCase().includes(x)))hmpKiCadInput.accept+=','+extra.join(',');}
const hmpImageInput=document.getElementById('midi');
const HMP_CAD_EXT = new Set(['stl', 'dxf', 'dwg', 'svg', 'obj', 'off', 'ply', '3mf', 'gcode', 'nc', 'ngc',
    'gco', 'gc', 'g', 'tap', 'cnc', 'mpf', 'ncc', 'cam', 'eia', 'min', 'anc', 'ufp', 'bgcode',
    'step', 'stp', 'iges', 'igs', 'brep', 'fcstd', ...HMP_KICAD_EXT]);
if (hmpKiCadInput) {
    const accept = new Set(hmpKiCadInput.accept.split(',').filter(Boolean));
    for (const extension of HMP_CAD_EXT) accept.add('.' + extension);
    for (const extension of 'dot dotx odt ott fodt xlt xltx ots fods pps ppsx otp fodp odg otg fodg'.split(' ')) accept.add('.' + extension);
    for (const extension of 'hmpscore nwc nwctxt mxl musicxml mscx mscz gp gp3 gp4 gp5 gpx mus musx'.split(' ')) accept.add('.' + extension); // music scores (score editor)
    for (const extension of HMP_CODE_EXT) accept.add('.' + extension); // every source-code extension the code viewer knows (cu, cl, ...)
    hmpKiCadInput.accept = [...accept].join(',');
}
const HMP_XAUDIO_EXT=new Set('mpc mp1 xm s3m it 669 mtm stm umx gsm dss shn ofr sln sph mptm okt far ult amf ams dbm dmf dsm mdl med mt2 psm ptm j2b mo3 vgm vgz nsf nsfe spc gbs hes kss ay sap gym thd truehd mlp dtshd ec3 a52 sbc msbc dfpwm adx brstm bfstm hca genh svag xwma mmf 8svx svx sd2 paf pvf sox ircam nist'.split(' '));
const HMP_XVIDEO_EXT=new Set('m1v m2v mpe mj2 swf bik smk ivf y4m h264 264 h265 265 hevc avs trp tp m2t mod mp4v m4s wtv dv dif gxf obu av1 cavs mpv drc dirac evo fli flc flx amv mtv nsv nuv roq thp vqa xmv mve h261 h263 mjpg jpgv bk2 vc1 mxg ivr pmp wve'.split(' '));
{const el=document.getElementById('midi');if(el){const have=new Set(el.accept.toLowerCase().split(','));const more=[...HMP_XAUDIO_EXT,...HMP_XVIDEO_EXT].map(x=>'.'+x).filter(x=>!have.has(x));if(more.length)el.accept+=','+more.join(',');}}
// Complete the file picker from the routing tables above (single source): every routed extension plus eps, so no file type is greyed out in the dialog. tools/count-extensions.mjs checks this line exists.
{const el=document.getElementById('midi');if(el){const have=new Set(el.accept.toLowerCase().split(','));const more=[...HMP_DOC_EXT,...HMP_IMG_EXT,...HMP_ALIAS_MAP.keys(),'eps'].map(x=>'.'+x).filter(x=>!have.has(x));if(more.length)el.accept+=','+more.join(',');}}
const hmpRouteCache=new WeakMap();
const hmpExtOf=hmpCanonicalExt;
const hmpFeatureName=k=>k==='image'?'image viewer':k==='cad'?'CAD viewer':'document viewer';
const hmpViewerKind=e=>HMP_CODE_EXT.has(e)?'document':HMP_CAD_EXT.has(e)?'cad':HMP_DOC_EXT.has(e)?'document':HMP_IMG_EXT.has(e)?'image':(globalThis.hmpVisualViewers?.has(e)?'document':null);
// Synchronous routing by extension/type tables. Same priority as before: viewer, soundfont, subtitle, midi, video, audio.
function hmpRouteExt(f){
    const ext=hmpExtOf(f),vk=hmpViewerKind(ext);
    if(hmpCodeAmbiguous(ext)&&(hmpForcedCodecs.get(f)==='video'||(!hmpForcedCodecs.has(f)&&/^video\//i.test(f.type||''))))return {kind:'video',ext,via:'ext'};
    if(vk)return {kind:vk,ext,via:'ext'};
    const forced=hmpForcedCodecs.get(f);if(forced==='audio'||forced==='video')return {kind:forced,ext,via:'ext'};
    if(ext==='sf2')return {kind:'sf2',ext,via:'ext'};
    if((0,subtitles_js_1.isSubtitleFile)(f))return {kind:'subtitle',ext,via:'ext'};
    if(/\.midi?$/i.test(f.name))return {kind:'midi',ext,via:'ext'};
    const probe=HMP_ALIAS_MAP.has(hmpRawExt(f))?hmpAliasFile(f,ext):f;
    if((0,playlist_js_1.isVideoFile)(probe)||HMP_XVIDEO_EXT.has(ext))return {kind:'video',ext,via:'ext'};
    if((0,media_view_js_1.isAudioFile)(probe)||HMP_XAUDIO_EXT.has(ext))return {kind:'audio',ext,via:'ext'};
    return {kind:'unknown',ext,via:'ext'};
}
// Folder scans keep only what they kept before; everyday text-like documents are never picked up from folders.
function hmpFolderKeep(f){const r=hmpRouteExt(f);if(r.kind==='unknown'||r.kind==='sf2'||(HMP_EXE_EXT.has(r.ext)&&r.ext!=='obj'))return false;if(r.kind==='document'||r.kind==='image'||r.kind==='cad')return !hmpTextLike(f);return true;}
// Content sniffing of the first bytes. Returns {ext} (a canonical extension), {reason} or null.
function hmpSniff(b){
    const n=b.length;if(!n)return {reason:'empty'};
    const t=new TextDecoder('latin1').decode(b),at=(o,s)=>t.startsWith(s,o),u16=o=>b[o]|b[o+1]<<8;
    if(at(0,'MThd'))return {ext:'mid'};
    if(n>=78&&(t.substr(60,8)==='BOOKMOBI'||t.substr(60,8)==='TEXtREAd'))return {ext:'mobi'}; // Kindle / Mobipocket book with a .pdb or .prc name
    if(n>=20&&b[0]===0x7F&&at(1,'ELF'))return {ext:'elf'};
    if(n>=8&&b[0]===0&&b[1]===0x61&&b[2]===0x73&&b[3]===0x6D&&b[4]===1&&b[5]===0&&b[6]===0&&b[7]===0)return {ext:'wasm'};
    if(n>=8&&((b[0]===0xCE&&b[1]===0xFA&&b[2]===0xED&&b[3]===0xFE)||(b[0]===0xCF&&b[1]===0xFA&&b[2]===0xED&&b[3]===0xFE)||(b[0]===0xFE&&b[1]===0xED&&b[2]===0xFA&&(b[3]===0xCE||b[3]===0xCF))))return {ext:'macho'};
    if(n>=16&&b[0]===0xCA&&b[1]===0xFE&&b[2]===0xBA&&b[3]===0xBE&&b[4]===0&&b[5]===0&&b[6]===0&&b[7]>=1&&b[7]<=30&&b[8]===1&&b[9]===0)return {ext:'macho'};
    if(n>=8&&b[0]===0xCA&&b[1]===0xFE&&b[2]===0xBA&&b[3]===0xBE&&((b[4]===0&&b[5]===0)||(b[4]===0xFF&&b[5]===0xFF))&&b[6]===0&&b[7]>=45&&b[7]<=80)return {ext:'class'};
    if(n>=0x44&&b[0]===0x4D&&b[1]===0x5A){const lf=b[0x3C]|b[0x3D]<<8|b[0x3E]<<16;if(lf>=0x40&&lf+4<=n&&at(lf,'PE\0\0'))return {ext:'exe'};}
    if(n>=8&&b[2]===0x0D&&b[3]===0x0A){const v=u16(0);if((v>=3000&&v<3800)||(v>=50000&&v<=63000)||v===20121)return {ext:'pyc'};}
    if(/^(?:\xEF\xBB\xBF)?!NoteWorthyComposer/.test(t))return {ext:'nwctxt'};if(at(0,'[NoteWorthy Composer')||at(0,'[NWZ]'))return {ext:'nwc'};if(/^\s*\{"hmpscore"/.test(t))return {ext:'hmpscore'};
    if(at(0,'!<arch>\n')||at(0,'!<thin>\n'))return {ext:'a'};
    if(at(0,'\x4C\x00\x00\x00\x01\x14\x02\x00\x00\x00\x00\x00\xC0\x00\x00\x00\x00\x00\x00\x46'))return {ext:'lnk'};
    if(/^(?:\xEF\xBB\xBF)?\[Desktop Entry\]/.test(t))return {ext:'desktop'};
    if(at(0,'RIFF')||at(0,'RF64')||at(0,'BW64')){const f=t.substr(8,4);return at(0,'RIFF')?(f==='WAVE'?{ext:'wav'}:f==='AVI '?{ext:'avi'}:f==='WEBP'?{ext:'webp'}:f==='sfbk'?{ext:'sf2'}:null):{ext:'rf64'};}
    if(at(0,'FORM')&&/^AIF[FC]$/.test(t.substr(8,4)))return {ext:'aif'};
    if(at(0,'caff'))return {ext:'caf'};
    if(at(0,'riff\x2E\x91\xCF\x11'))return {ext:'w64'};
    if(at(0,'ID3'))return {ext:'mp3'};
    if(at(0,'OggS'))return {ext:'ogg'};
    if(at(0,'fLaC'))return {ext:'flac'};
    if(at(4,'ftyp')&&n>=16){
        const d=new DataView(b.buffer,b.byteOffset,b.byteLength);let size=d.getUint32(0),off=8;
        if(size===1){if(n<24)return null;const large=d.getBigUint64(8);size=large>BigInt(n)?n:Number(large);off=16;}
        if(size===0)size=n;
        if(size<off+8||n<off+8)return null;
        const br=t.substr(off,4),brands=[br];
        for(let i=off+8;i+4<=Math.min(size,n);i+=4)brands.push(t.substr(i,4));
        if(brands.some(x=>x==='avif'||x==='avis'))return {ext:'avif'};
        if(brands.some(x=>/^(heic|heix|hevc|hevx|heim|heis|hevm|hevs)$/.test(x)))return {ext:'heic'};
        if(brands.some(x=>x==='mif1'||x==='msf1'))return {ext:'heif'};
        return /^(M4A|M4B|M4P|F4A)/.test(br)?{ext:'m4a'}:br==='qt  '?{ext:'mov'}:{ext:'mp4'};
    }
    if(n>=6&&b[0]===0&&b[1]===0&&b[3]===0&&u16(4)>0){
        if(b[2]===1)return {ext:'ico'};if(b[2]===2)return {ext:'cur'};
    }
    if(n>=2&&b[0]===0xff&&b[1]===0x0a)return {ext:'jxl'};
    if(n>=12&&b[0]===0&&b[1]===0&&b[2]===0&&b[3]===12&&b[8]===13&&b[9]===10&&b[10]===135&&b[11]===10){
        if(at(4,'JXL '))return {ext:'jxl'};if(at(4,'jP  '))return {ext:'jp2'};
    }
    if(b[0]===0x1A&&b[1]===0x45&&b[2]===0xDF&&b[3]===0xA3)return {ext:t.slice(0,64).includes('webm')?'webm':'mkv'};
    if(b[0]===0x89&&at(1,'PNG'))return {ext:'png'};
    if(b[0]===0xFF&&b[1]===0xD8&&b[2]===0xFF)return {ext:'jpg'};
    if(/^GIF8[79]a/.test(t))return {ext:'gif'};
    if(at(0,'BM')&&n>=14&&!(b[6]|b[7]|b[8]|b[9]))return {ext:'bmp'};
    if((at(0,'II*\0')||at(0,'MM\0*')||at(0,'II+\0')))return {ext:'tif'};
    if(t.slice(0,1024).includes('%PDF-'))return {ext:'pdf'};
    if(at(0,'PK\x03\x04')){
        const nl=u16(26),xl=u16(28),first=t.substr(30,nl);
        if(first==='mimetype'){const mt=t.substr(30+nl+xl,90);
            if(mt.includes('opendocument.text'))return {ext:'odt'};if(mt.includes('opendocument.spreadsheet'))return {ext:'ods'};
            if(mt.includes('opendocument.presentation'))return {ext:'odp'};if(mt.includes('opendocument.graphics'))return {ext:'odg'};
            if(mt.includes('hwp+zip'))return {ext:'hwpx'};}
        if(t.includes('word/'))return {ext:'docx'};if(t.includes('xl/'))return {ext:'xlsx'};if(t.includes('ppt/'))return {ext:'pptx'};
        return {archive:true};}
    if(at(0,'PK\x05\x06')||at(0,'Rar!')||at(0,'7z\xBC\xAF')||(b[0]===0x1F&&b[1]===0x8B))return {archive:true};
    if(/^AC10\d\d/.test(t))return {ext:'dwg'};
    if(at(0,'AutoCAD Binary DXF'))return {ext:'dxf'};
    if(/^(?:\xEF\xBB\xBF)?\s*0\s*\r?\n\s*SECTION\s*\r?\n/.test(t))return {ext:'dxf'};
    if(/^\s*solid\b/.test(t)&&t.includes('facet'))return {ext:'stl'};
    if(/^(?:\xEF\xBB\xBF)?\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)?(<!DOCTYPE[^>]*>\s*)?<svg[\s>]/i.test(t))return {ext:'svg'};
    if(at(0,'{\\rtf'))return {ext:'rtf'};
    if(at(0,'WEBVTT'))return {ext:'vtt'};
    if(b[0]===0xFF&&(b[1]&0xE0)===0xE0&&(b[1]&6)!==6&&n>3)return {ext:(b[1]&6)===0?'aac':'mp3'};
    if(at(0,'ADIF'))return {ext:'aac'};
    if(b[0]===0x30&&b[1]===0x26&&b[2]===0xB2&&b[3]===0x75)return {ext:'asf'};
    if(b[0]===0&&b[1]===0&&b[2]===1&&(b[3]===0xBA||b[3]===0xB3))return {ext:'mpg'};
    if(at(0,'FLV\x01'))return {ext:'flv'};
    if(at(0,'wvpk'))return {ext:'wv'};if(at(0,'TTA1'))return {ext:'tta'};if(at(0,'MAC '))return {ext:'ape'};
    if(at(0,'DSD '))return {ext:'dsf'};if(at(0,'FRM8'))return {ext:'dff'};if(at(0,'MPCK')||at(0,'MP+'))return {ext:'mpc'};
    if(at(0,'Creative Voice File'))return {ext:'voc'};if(at(0,'.snd'))return {ext:'au'};
    if(at(0,'Extended Module:'))return {ext:'xm'};if(at(0,'IMPM'))return {ext:'it'};if(at(0,'OFR '))return {ext:'ofr'};
    return null;
}
// Wait (at most 3 s) for the visual-viewer scripts to finish loading or fail; then say whether this extension has a viewer.
async function hmpViewerAvailable(ext){
    if(typeof globalThis.hmpVisualViewers?.get(ext)==='function')return true;
    await Promise.race([globalThis.hmpViewersReady||Promise.resolve(),new Promise(r=>setTimeout(r,3000))]);
    return typeof globalThis.hmpVisualViewers?.get(ext)==='function';
}
async function hmpTruncatedEbmlHeader(file){
    const head=new Uint8Array(await file.slice(0,12).arrayBuffer());
    if(head.length<4||head[0]!==0x1a||head[1]!==0x45||head[2]!==0xdf||head[3]!==0xa3)return false;
    if(head.length<5)return true;
    let width=1,mask=0x80;
    while(width<=8&&!(head[4]&mask)){width++;mask>>=1;}
    if(width>8||head.length<4+width)return true;
    let size=BigInt(head[4]&(mask-1));
    for(let i=5;i<4+width;i++)size=(size<<8n)|BigInt(head[i]);
    // The EBML header needs a finite size and must be followed by a Segment.
    return size===(1n<<BigInt(width*7))-1n||BigInt(4+width+4)+size>BigInt(file.size);
}
// .ts/.mts can be TypeScript source or an MPEG transport stream; do not break video playback.
async function hmpCodeTransport(file){
 const b=new Uint8Array(await file.slice(0,4096).arrayBuffer());
 for(const stride of [188,192,204])for(let i=0;i<stride&&i+2*stride<b.length;i++)if(b[i]===0x47&&b[i+stride]===0x47&&b[i+2*stride]===0x47&&(b[i+3]&0x30)&&(b[i+stride+3]&0x30)&&(b[i+2*stride+3]&0x30))return true;
 if(b[0]===255&&b[1]===254||b[0]===254&&b[1]===255)return false;
 if(b.includes(0)){let even=0,odd=0;for(let i=0;i<b.length;i++)if(!b[i])i%2?odd++:even++;if(b.length>=4&&(odd>b.length*.18&&even<b.length*.05||even>b.length*.18&&odd<b.length*.05))return false;return true;}
 try{new TextDecoder('utf-8',{fatal:true}).decode(b,{stream:true});return false}catch{try{new TextDecoder('euc-kr',{fatal:true}).decode(b,{stream:true});return false}catch{return true}}
}
async function hmpRouteCompute(file){
    if(hmpCodeAmbiguous(hmpExtOf(file)))hmpForcedCodecs.set(file,await hmpCodeTransport(file)?'video':'code');
    let r=hmpRouteExt(file);
    if(file.size===0&&!file.hmpNewDoc)return {kind:'unsupported',via:'sniff',ext:r.ext,file,reason:'empty'}; // hmpNewDoc: File > New in the text editor
    if(r.ext==='txt'){
        try{
            const b=new Uint8Array(await file.slice(0,4096).arrayBuffer());
            if(!hmpLooksText(b,{legacy:true,empty:true,partial:file.size>b.length}))return {kind:'unsupported',via:'sniff',ext:hmpRawExt(file),file,reason:'binary-text'};
            if(HMP_SHEBANG_EXT.has(hmpRawExt(file))){const she=hmpShebangExt(b);if(she){const f=new File([file],file.name.replace(/\.[^.\\/]*$/,'')+'.'+she,{type:file.type,lastModified:file.lastModified});r={...hmpRouteExt(f),via:'sniff',file:f};file=f;}}
            const sc=hmpSniff(b);if(sc?.ext==='nwctxt'||sc?.ext==='hmpscore'){const f=new File([file],file.name.replace(/\.[^.\\/]*$/,'')+'.'+sc.ext,{type:file.type,lastModified:file.lastModified});r={...hmpRouteExt(f),via:'sniff',file:f};file=f;} // a score saved with a .txt name
        }catch{return {kind:'unsupported',via:'sniff',ext:hmpRawExt(file),file,reason:'unreadable'};}
    }
    // Newly accepted audio/video aliases must also satisfy the existing player/decoder filename tests.
    if((r.kind==='audio'||r.kind==='video')&&HMP_ALIAS_MAP.has(hmpRawExt(file))&&hmpRawExt(file)!==r.ext){
        const original=file;
        file=hmpAliasFile(file,r.ext);
        if(hmpForcedCodecs.has(original))hmpForcedCodecs.set(file,hmpForcedCodecs.get(original));
    }
    if((r.kind==='audio'||r.kind==='video')&&file.size===0)return {kind:'unsupported',via:'sniff',ext:r.ext,file,reason:'empty'};
    if((r.ext==='webm'||r.ext==='mkv')&&await hmpTruncatedEbmlHeader(file))
        return {kind:'unsupported',via:'sniff',ext:r.ext,file,reason:'damaged'};
    const damaged=['pdf','ai','png','jpg','jpeg','gif','webp','avif','apng','ico','cur','heic','heif','jxl','jp2'];
    let sn=null,sniffed=false,sample=null;
    if(r.kind==='unknown'||damaged.includes(r.ext)||HMP_IMG_EXT.has(r.ext)){
        try{sample=new Uint8Array(await file.slice(0,4096).arrayBuffer());sn=hmpSniff(sample);sniffed=true;}
        catch(e){console.warn('Cannot read the start of',file.name,e);if(r.kind==='unknown')return {kind:'unsupported',via:'sniff',ext:r.ext,file,reason:'unreadable'};}
    }
    if(r.ext==='ai'&&sn?.ext!=='pdf'){const aiOk=(await import('./visual-viewers/ai-legacy-viewer.mjs')).aiRouteOk(sample);return aiOk?{kind:'document',via:'sniff',ext:'ai',file}:{kind:'unsupported',via:'sniff',ext:'ai',file,reason:(sn?.reason==='empty'?'empty':'ai-unsupported')};}
    if(r.kind==='unknown'){
        if(sn?.ext){
            const same=r.ext===sn.ext;let f=file;
            if(!same){const base=file.name.replace(/\.[^.\\/]*$/,'')||file.name;f=new File([file],base+'.'+sn.ext,{type:file.type,lastModified:file.lastModified});}
            r={...hmpRouteExt(f),via:'sniff',file:f};
            if(r.kind==='unknown')r={kind:'unsupported',via:'sniff',ext:r.ext,file:f};
        }else if(!sn?.archive&&!sn?.reason&&!HMP_NO_TEXT_FALLBACK.has(hmpRawExt(file))&&sample&&hmpLooksText(sample,{legacy:/^text\//i.test(file.type||''),partial:file.size>sample.length})){
            const she=hmpShebangExt(sample);
            if(she){const f=new File([file],(file.name.replace(/\.[^.\\/]*$/,'')||file.name)+'.'+she,{type:file.type,lastModified:file.lastModified});r={...hmpRouteExt(f),via:'sniff',file:f};}
            else{hmpKnownText.add(file);r={kind:'document',via:'sniff',ext:'txt',file};}
        }else r={kind:'unsupported',via:'sniff',ext:r.ext,file,reason:sn?.reason||(sn?.archive?'archive':'unknown')};
    }else if(sniffed&&r.via==='ext'&&(damaged.includes(r.ext)||HMP_IMG_EXT.has(r.ext))){
        const fam=e=>e==='jpeg'?'jpg':e==='tiff'?'tif':e==='apng'?'png':e==='heic'?'heif':e;
        if(sn?.ext&&fam(sn.ext)!==fam(r.ext)){
            const base=file.name.replace(/\.[^.\\/]*$/,'')||file.name,f=new File([file],base+'.'+sn.ext,{type:file.type,lastModified:file.lastModified});
            r={...hmpRouteExt(f),via:'sniff',file:f};
        }else if(!sn?.ext&&damaged.includes(r.ext)&&file.size>0)r={kind:'unsupported',via:'sniff',ext:r.ext,file,reason:'damaged'};
        else r.file=file;
    }else r.file=file;
    if(r.kind==='document'||r.kind==='image'||r.kind==='cad'){
        if(!await hmpViewerAvailable(r.ext)){r.missing=true;r.feature=hmpFeatureName(r.kind);}
    }
    return r;
}
function hmpRoute(file){let p=hmpRouteCache.get(file);if(!p){p=hmpRouteCompute(file);hmpRouteCache.set(file,p);p.then(r=>{if(r.file&&r.file!==file)hmpRouteCache.set(r.file,Promise.resolve(r));});}return p;}
globalThis.hmpRoute=hmpRoute;
// Friendly bilingual messages (Korean first). Raw details stay in the console.
const hmpUnsupportedText=(name,ext)=>'This file type'+(ext?' (.'+ext+')':'')+" can't be opened here"+(name?': '+name:'');
function hmpRouteMessage(r,file){
    const name=(r?.file||file)?.name||'';
    if(r?.missing)return '"'+name+'" — the '+r.feature+' could not be loaded. Please reload the page or update your browser.';
    if(r?.reason==='ai-nonpdf')return 'Only PDF-compatible Illustrator (.ai) files can be opened. Export to PDF or SVG: '+name;
    if(r?.reason==='ai-unsupported')return 'This file could not be read as an Illustrator (.ai) drawing. Re-save it from Illustrator as PDF or SVG and open that copy: '+name;
    if(r?.reason==='binary-text')return 'This file is not plain text: '+name;
    if(r?.reason==='empty')return 'This file is empty, so there is nothing to show.';
    if(r?.reason==='damaged')return 'This file looks damaged or is not a real .'+r.ext+' file: '+name;
    if(r?.reason==='unreadable')return 'This file could not be read: '+name;
    return hmpUnsupportedText(name,r?.ext??hmpExtOf(file));
}
const hmpFriendlyError=(msg,e)=>Object.assign(Error(msg,{cause:e}),{hmpFriendly:true});
let hmpLoadName='';
function hmpFriendlyMessage(e){
    const m=String(e?.message||e);
    if(e?.hmpFriendly)return m;
    if(/FFmpeg exit \d+|Invalid data found|Decoder produced no output|Aborted\(/.test(m)){console.error('[HMP] codec error for '+hmpLoadName+':',m);return hmpUnsupportedText(hmpLoadName,hmpLoadName?hmpExtOf({name:hmpLoadName}):'');}
    const t=hmpTechnicalMessage(e,m);if(t){console.warn('[HMP] '+(e?.name||'Error')+' for '+hmpLoadName+':',m);return t;}
    return m;
}
// Raw browser / engine error texts (never meant for users) -> one friendly sentence. Developer-written sentences pass through unchanged.
function hmpTechnicalMessage(e,m){
    const n=e?.name||'';
    if(n==='QuotaExceededError'||/quota/i.test(m))return 'There is not enough free storage on this device for that. Free some space, or try a smaller file.';
    if(n==='NotAllowedError'||n==='SecurityError')return 'The browser did not allow that. Please try again and choose Allow when asked.';
    if(n==='NotFoundError'||n==='NotReadableError'||/NotReadableError|could not be read|file not found/i.test(m))return 'The file could not be read. It may have been moved, renamed or locked by another program. Please choose it again.';
    if(n==='DataCloneError'||n==='InvalidStateError')return 'Something went wrong while preparing the file. Please try again or reload the page.';
    if(e instanceof RangeError||/out of memory|allocation failed|Invalid (typed )?array length|Array buffer allocation|memory access out of bounds|Maximum call stack/i.test(m))return 'This needs more memory than the browser can give right now. Try closing other tabs, or open a smaller file.';
    if(/Failed to fetch|NetworkError|Load failed|network error|ERR_[A-Z_]+/i.test(m))return 'A needed file could not be loaded. Check your connection and reload the page.';
    if(e instanceof TypeError||e instanceof ReferenceError||e instanceof SyntaxError||/is not (a function|defined|iterable|a constructor)|Cannot (read|set|destructure) propert|undefined|null is not|Unexpected token|\[object /.test(m))return 'Something went wrong while handling this file. Please try again, or reload the page.';
    if(/^(CompileError|LinkError|RuntimeError)\b|WebAssembly|unreachable executed/i.test(n+' '+m))return 'A built-in component could not run on this browser. Please reload the page, or try a current Chrome, Edge or Firefox.';
    return '';
}
globalThis.hmpFriendlyMessage=hmpFriendlyMessage;
// A MIDI that cannot be opened: one friendly line for the user; the technical text goes only to the console.
// Longest piece the canonical MEV index can hold, as friendly text; derived from the sample clock, not hard-coded.
function hmpMevSpanText(samples){const h=samples/mev_cache_js_1.MEV_CLOCK/3600;return 'about '+(h<2000?Math.round(h)+' hours':Math.round(h/8766).toLocaleString('en-US')+' years');}
function hmpMidiOpenMessage(e,files){const tech=String(e?.workerMessage||e?.message||e);if(!files.some(f=>/\.(mid|midi|kar|rmi)$/i.test(f?.name||'')))return null;console.warn('[HMP] MIDI could not be opened:',tech);if(/MEV index exceeds limit/.test(tech))return 'This piece is too long to play (over '+hmpMevSpanText(Number.MAX_SAFE_INTEGER)+').';if(/MEV event count exceeds limit/.test(tech))return 'This piece has too many notes to play.';if(/MEV index invalid position/.test(tech))return 'This MIDI file has invalid timing and cannot be played.';if(/Invalid MIDI header|Invalid MIDI size/.test(tech))return "This file isn't a MIDI file.";return 'This file could not be opened.';}
globalThis.hmpMidiOpenMessage=hmpMidiOpenMessage;
function hmpReportSkipped(skipped,opened){
    if(!skipped.length)return;
    for(const s of skipped)console.warn('[HMP] skipped',s.file.name,s.route.kind,s.route.reason||s.route.feature||'');
    let msg;
    if(skipped.length===1)msg=hmpRouteMessage(skipped[0].route,skipped[0].file);
    else if(skipped.every(s=>s.route.missing&&s.route.feature===skipped[0].route.feature))msg=hmpRouteMessage(skipped[0].route,skipped[0].file)+' ('+skipped.length+')';
    else msg=skipped.length+' files were skipped: '+skipped.slice(0,5).map(s=>s.file.name).join(', ')+(skipped.length>5?' …':'');
    status((opened?opened+' opened. ':'')+msg);
}
// Exact filename matches always win. A lone MIDI and lone unmatched LRC form
// an unambiguous pair even when their basenames differ (including separate opens).
function hmpAutoLinkSingleLrc(pl, media, subtitles){
 const midi=f=>/\.midi?$/i.test(f?.name||'');
 const lrc=f=>/\.lrc$/i.test(f?.name||'');
 let item,file;
 if(media.length===1&&midi(media[0])){
  const selected=pl.items.filter(x=>x.file===media[0]);
  if(selected.length!==1)return null;
  item=selected[0];
  if(subtitles.length===1&&lrc(subtitles[0]))file=subtitles[0];
  else if(!subtitles.length&&pl.items.length===1){
   const pending=[...new Set(pl.subtitles.values())].filter(f=>!pl.items.some(x=>x.subtitle===f));
   if(pending.length===1&&lrc(pending[0]))file=pending[0];
  }
 }else if(!media.length&&subtitles.length===1&&lrc(subtitles[0])&&pl.items.length===1&&midi(pl.items[0].file)){
  item=pl.items[0];file=subtitles[0];
 }
 if(!file||!item||item.subtitle||pl.items.some(x=>x.subtitle===file))return null;
 item.subtitle=file;
 return item;
}
async function files(list, opts = {}) {
    { const seen = globalThis.hmpSeenFiles ??= new Set(); for (const f of list) { seen.delete(f); seen.add(f); } while (seen.size > 4000) seen.delete(seen.values().next().value); } // every file given to the app this session (the TeX build looks here for project files)
    globalThis.hmpSiblingFiles = Array.from(list); globalThis.hmpOpenLocalFile = f => files([f], { open: true }); // lets the Markdown and HTML viewers find files next to the opened one
    if (opts.open && !await hmpExitEditingModes()) return;
    invalidateAudioPrefetch();
    hmpClearSubtitleUndo();
    const arr = [], routes = new Map(), skipped = [];
    for (const f0 of (globalThis.hmpGroupGerberFiles?.(Array.from(list), opts.paths) || Array.from(list))) {
        let r;
        try { r = await hmpRoute(f0); } catch (e) { console.warn('[HMP] routing failed', f0.name, e); r = { kind: 'unsupported', via: 'sniff', ext: hmpExtOf(f0), file: f0 }; }
        if (r.kind === 'unsupported' || r.missing) { skipped.push({ file: f0, route: r }); continue; }
        arr.push(r.file); routes.set(r.file, r);
    }
    const isSoundfont = f => routes.get(f).kind === 'sf2';
    const isSubtitle = f => routes.get(f).kind === 'subtitle';
    const media = arr.filter(f => !isSoundfont(f) && !isSubtitle(f));
    try {
    for (const f of arr.filter(isSoundfont)) await load(f);
    for (const f of media) {
        const k = routes.get(f).kind;
        if ((k === 'audio' || k === 'video') && !(0, media_view_js_1.isAudioFile)(f) && !(0, playlist_js_1.isVideoFile)(f))
            hmpForcedCodecs.set(f, 'video');
    }
    if (opts.internal) for (const x of playlist.items.filter(x => x.internal)) { playlist.remove(x.id); } // score playback keeps one hidden item that each Play replaces
    const first = playlist.append(media); if (opts.internal) for (const x of playlist.items) if (x === first) x.internal = true;
    let currentChanged = false;
    const subtitleFiles=arr.filter(isSubtitle);
    for (const f of subtitleFiles) {
    const matched = playlist.attach(f);
    if (matched.some(x => x.id === playlist.current))
        currentChanged = true;
}
const autoLinked=hmpAutoLinkSingleLrc(playlist,media,subtitleFiles);
if(autoLinked?.id===playlist.current)currentChanged=true;
renderPlaylist(); if (!opts.internal && playlist.items.filter(x => !x.internal).length > 1 && !$('playlist').open)
    $('playlist').show(); if (first && (playlist.current === null || opts.open)) {
    selectedEntry = first.id;
    await playEntry(first.id, false);
}
else if (currentChanged && !hmpVisualSession) {
    const item = playlist.items.find(x => x.id === playlist.current);
    if (item)
        await applySubtitle(item);
} if (first && !opts.open && playlist.current !== first.id) status('Added to playlist: ' + media.map(f => f.name).join(', ') + ' — double-click to play'); if (!media.length && arr.some(isSubtitle))
    status(autoLinked?'Lyrics linked automatically: '+autoLinked.subtitle.name:'Subtitles linked by filename (unmatched files retained for later media).');
    } finally { hmpReportSkipped(skipped, media.length); }
}
// Decode at most one upcoming audio track. The selection is retained for shuffle too.
let audioPrefetch=null, audioPrefetchRevision=0;
let backgroundJob=null; const bgRecords=new Map();
function bgRec(file){let r=hmpPrepared.get(file);if(!r){r={bytes:0};hmpPrepared.set(file,r);}return r;}
function bgBytes(){let n=0;for(const r of bgRecords.values())n+=r.bytes||0;return n;}
function bgKeep(r,key,value,bytes){const old=r[key+'Bytes']||0;if(bgBytes()-old+bytes>HMP_WARM_LIMIT)return false;r[key]=value;r[key+'Bytes']=bytes;r.bytes=(r.bytes||0)-old+bytes;return true;}
function bgPackedBytes(p){let n=0;for(const track of p?.pages||[])for(const page of track||[])n+=page.byteLength||0;return n;}
function cancelBackground(){const j=backgroundJob;if(!j)return;j.cancelled=true;j.client?.close();j.pcm?.close();if(j.song)(0,mev_cache_js_1.releasePackedMev)(j.song);j.abort?.abort();j.analysis?.terminate?.();}
const bgSettings=()=>JSON.stringify([player.realtimeMode,!!player.output,+$('rate').value,player.speed,player.pitch,hmpReverse(),synth.options,synth.tuning,synth.reference,synth.autoTuning,synth.mirror,synth.midiStereoMode,font,readNotationThreshold(),sheet.scoreOptions?.groups,sheet.scoreOptions?.clefMode]);
function bgLabel(item,txt){const el=$('playlistitems').querySelector('[data-id="'+item.id+'"] .playlist-prep-status');if(el)el.textContent=txt?' · '+txt:'';}
let hmpBgHoldUntil=0;
hmpKeepHook=(f,key,value,bytes)=>{const r=bgRec(f);bgRecords.set(f,r);return bgKeep(r,key,value,bytes);};
const hmpIsAudioItem=x=>!hmpVisualMountFor(x.file)&&!(0,playlist_js_1.isVideoFile)(x.file)&&(0,media_view_js_1.isAudioFile)(x.file);
// Next items first (wrapping), the retained shuffle pick before everything.
function hmpBgOrder(){const items=playlist.items,i=items.findIndex(x=>x.id===playlist.current);let order=i<0?items.slice():items.slice(i+1).concat(items.slice(0,i+1));const pick=audioPrefetch?.item;if(pick&&order.includes(pick))order=[pick,...order.filter(x=>x!==pick)];return order;}
// Decoded PCM is kept only for the current item, the previous one and the next two audio items.
function hmpAudioWindow(){const s=new Set(),items=playlist.items,i=items.findIndex(x=>x.id===playlist.current);if(i>=0){s.add(items[i].id);if(i>0)s.add(items[i-1].id);}let n=0;for(const x of hmpBgOrder()){if(n>=2)break;if(x.id!==playlist.current&&hmpIsAudioItem(x)){s.add(x.id);n++;}}return s;}
function hmpDrop(r,key){r.bytes=(r.bytes||0)-(r[key+'Bytes']||0);delete r[key];r[key+'Bytes']=0;}
function hmpBgEvict(){const win=hmpAudioWindow();let freed=false;for(const x of playlist.items){const r=hmpPrepared.get(x.file);if(r?.audio&&!win.has(x.id)){hmpDrop(r,'audio');freed=true;if(r.state==='Prepared'&&r.analysis){r.state='Analysed';bgLabel(x,r.state);}}}if(freed)for(const r of bgRecords.values())r.audioLimited=false;}
// Removed from the playlist: free the large data, keep the small results.
function hmpBgShed(r){if(r.audio)hmpDrop(r,'audio');if(r.score)hmpDrop(r,'score');if(r.scan?.packed){const res=r.scan.result;hmpDrop(r,'scan');r.scan={result:res};}r.bytes=0;r.done=undefined;r.state=undefined;for(const x of bgRecords.values())x.audioLimited=false;}
function hmpBgNeeds(x,settings,win){const r=bgRec(x.file);if(hmpIsAudioItem(x))return !r.metadata||!hmpSegLikely(x.file)&&!r.audioFailed&&((!r.analysis&&!r.analysisFailed&&$('audio-analysis').checked)||(!r.audio&&!r.audioLimited&&win.has(x.id)));return r.done!==settings;}
function hmpBgPick(settings){const win=hmpAudioWindow();return hmpBgOrder().find(x=>x.id!==playlist.current&&!hmpVisualMountFor(x.file)&&hmpBgNeeds(x,settings,win));}
// The current song's own analysis or start comes first.
function hmpBgBusy(){if(performance.now()<hmpBgHoldUntil)return true;const b=player.audioBuffer,job=b&&hmpAudioAnalysis.get(b);return !!(job&&!job.result&&!job.error&&!$('spectrum').hidden&&$('audio-analysis').checked);}
function hmpRetireAudio(buf){const f=buf&&hmpAudioFiles.get(buf);if(!f||!playlist.items.some(x=>x.file===f))return;const r=bgRec(f);if(r.audio===buf)return;bgRecords.set(f,r);bgKeep(r,'audio',buf,buf.length*buf.numberOfChannels*4);}
async function hmpMetadata(f){const r=bgRec(f);if(r.metadata)return r.metadata;const s=await hmpSmallGet(f).catch(()=>({}));if(s.metadata)return r.metadata=s.metadata;const m=await (0,metadata_js_1.readMetadata)(f);r.metadata=m;hmpSmallPut(f,{metadata:m});return m;}
function hmpRememberScan(f,result,packed){const r=bgRec(f);if(r.scan?.result===result&&(r.scan.packed||!packed))return;bgRecords.set(f,r);if(!(packed&&bgKeep(r,'scan',{result,packed},bgPackedBytes(packed)+4096)))bgKeep(r,'scan',{result},4096);hmpSmallGet(f).then(s=>{if(!s.midiScan)hmpSmallPut(f,{midiScan:result});if(packed&&!s.mev2Stored){s.mev2Stored=true;hmpMevPut(f,packed);}}).catch(()=>{});}
// Seek index of a very large MIDI (checkpoints for far seeks, see hmp-automated-midi-pcm.js): the quick scan indexes the prefix it reached, the rest is built in one
// background worker that stops as soon as another file is opened. A finished index is stored so reopening the file needs no pass at all.
async function hmpSeekGet(file){try{const v=await hmpDbGet((await hmpFileKey(file))+'|seek');return v?.v===1?v.seek:null;}catch{return null;}}
function hmpSeekPut(file,seek){hmpFileKey(file).then(k=>hmpDbPut(k+'|seek',{v:1,seek})).catch(()=>{});}
async function hmpAttachSeekIndex(song,file,result,wasm,alive){
 if(!song.streaming||file.size<64*1048576||!globalThis.HMPSeekIndex)return;
 try{let seek=result.seek||null;const stored=await hmpSeekGet(file);if(stored&&(stored.done||(stored.cps?.length||0)>(seek?.cps?.length||0)))seek=stored;if(!alive())return;
  const index=new HMPSeekIndex(seek,file);song.seekIndex=index;
  if(!index.done)index.run({wasm:()=>wasm,makeClient:()=>new mev_client_js_1.MevClient(makeWorker('large-midi-worker.js')),alive,onDone:ix=>hmpSeekPut(file,{cps:ix.cps,done:true})});
 }catch{}
}
async function hmpQuietDecode(file,signal){const viaCodec=async()=>{const blob=await decodeFallback(file,false,signal,true);return hmpDecodeAudio(await blob.arrayBuffer(),blob.size);};if(hmpForcedCodecs.get(file)==='audio')return viaCodec();let bytes;try{bytes=await file.arrayBuffer();signal.throwIfAborted();return await hmpDecodeAudio(bytes,file.size);}catch(e){signal.throwIfAborted();return viaCodec();}}
async function hmpBgAudio(item,f,r,j,check){let limited=false;if(hmpSegLikely(f))return false;
 if(!r.analysis){const s=await hmpSmallGet(f).catch(()=>({}));check();if(s.analysis)r.analysis=s.analysis;}
 const want=hmpAudioWindow().has(item.id)&&!r.audioLimited,needAn=!r.analysis&&!r.analysisFailed&&$('audio-analysis').checked;
 let audio=r.audio;
 if(!audio&&!r.audioFailed&&(want||needAn)){const ctrl=j.abort=new AbortController();try{audio=await hmpQuietDecode(f,ctrl.signal);}catch(e){if(e.name!=='AbortError'&&!j.cancelled)r.audioFailed=true;throw e;}finally{j.abort=null;}check();
  if(want&&!bgKeep(r,'audio',audio,audio.length*audio.numberOfChannels*4)){r.audioLimited=true;limited=true;}}
 if(needAn&&audio){const job=j.analysis={progress:0};try{r.analysis=await hmpAnalyzeBuffer(audio,job);}catch(e){if(e.name==='AbortError'||j.cancelled)throw e;r.analysisFailed=true;console.warn('Background analysis: '+f.name,e);}finally{j.analysis=null;}check();if(r.analysis)hmpSmallPut(f,{analysis:r.analysis});}
 return limited;}
async function backgroundTick(){
    if(hmpReverse()){cancelBackground();return;}
    if(backgroundJob){if(!playlist.items.some(x=>x.id===backgroundJob.item.id)||backgroundJob.settings!==bgSettings())cancelBackground();return;}
    const files=new Set(playlist.items.map(x=>x.file));for(const [f,r] of bgRecords)if(!files.has(f)){bgRecords.delete(f);hmpBgShed(r);}hmpBgEvict();
    if(loadClient||codecLoadAbort||videoLoadAbort||activeConversion||sheet.pending||recordingAbort||player.starting||hmpBgBusy())return;
    const settings=bgSettings(),item=hmpBgPick(settings);if(!item)return;if(/\.midi?$/i.test(item.file.name)&&!synth.font)return;
    const f=item.file,r=bgRec(f),j=backgroundJob={item,settings,cancelled:false,client:null,pcm:null};bgRecords.set(f,r);bgLabel(item,'Preparing');
    const check=()=>{if(j.cancelled||settings!==bgSettings()||!playlist.items.some(x=>x.id===item.id))throw new DOMException('Cancelled','AbortError');};
    let limited=false;try{
        if(!r.metadata)r.metadata=await hmpMetadata(f);check();
        if(/\.midi?$/i.test(f.name)){
            const wasm=await (await embeddedFetch('wasm/core.wasm')).arrayBuffer();check();
            const needPacked=!!(player.realtimeMode||player.output);let scan=r.scan;if(!scan||needPacked&&!scan.packed){const s=await hmpSmallGet(f);check();if(s.midiScan){const p=needPacked?await hmpMevGet(f):null;check();if(p){scan={result:s.midiScan,packed:p};if(!bgKeep(r,'scan',scan,bgPackedBytes(p)+4096)){bgKeep(r,'scan',{result:s.midiScan},4096);limited=true;}}else if(!scan){scan={result:s.midiScan};bgKeep(r,'scan',scan,4096);}}}
            if(!scan||(needPacked&&!scan.packed)){const c=j.client=new mev_client_js_1.MevClient(makeWorker('large-midi-worker.js'));try{scan=await c.request('scan',{file:f,wasm,rate:mev_cache_js_1.MEV_CLOCK,prepareMev:needPacked});}finally{c.close();j.client=null;}check();hmpSmallPut(f,{midiScan:scan.result,mev2Stored:!!scan.packed});if(scan.packed)hmpMevPut(f,scan.packed);const bytes=bgPackedBytes(scan.packed)+4096;if(!bgKeep(r,'scan',scan,bytes)){bgKeep(r,'scan',{result:scan.result},4096);limited=true;}}
            const song=j.song={...scan.result,file:f,streaming:true,notes:[],events:[],visualRuns:[],reverse:hmpReverse()};if(scan.packed)(0,mev_cache_js_1.primePackedMev)(song,scan.packed);
            const { notationThreshold:threshold, groups, clefMode }=readScoreOptions();if(!hmpScoreMatches(r.score,threshold,groups,clefMode)){const s=await hmpScoreGet(f);check();if(hmpScoreMatches(s,threshold,groups,clefMode))bgKeep(r,'score',s,hmpScoreBytes(s.result));}if(!hmpScoreMatches(r.score,threshold,groups,clefMode)){const c=j.client=new mev_client_js_1.MevClient(makeWorker('sheet-worker.js'));let result;try{({result}=await c.request('prepare',{file:f,wasm,rate:song.clockRate||44100,duration:song.duration,scoreOptions:{chords:true,notationThreshold:threshold,groups,clefMode},pageWorkerSource:hmpWorkerSource('sheet-worker.js'),renderWorkers:Math.max(1,Math.min(4,(navigator.hardwareConcurrency||2)-1))}));}finally{c.close();j.client=null;}check();const bytes=result.pages.reduce((n,p)=>n+(p.image?.size||0),0)+result.pages.length*4096;hmpScorePut(f,{threshold,result});if(!bgKeep(r,'score',{threshold,result},bytes))limited=true;}
            if(!player.output){const frozen={ctx:synth.ctx,font:synth.font,options:structuredClone(synth.options),tuning:synth.tuning,reference:synth.reference,autoTuning:synth.autoTuning,mirror:synth.mirror,midiStereoMode:synth.midiStereoMode};const pcm=j.pcm=new large_pcm_js_1.LargePCM(frozen,e=>{j.failure=e;});await pcm.init(song,0,player.speed,player.pitch,+$('rate').value,hmpReverse(),()=>{},player.realtimeMode?'mev-pcm':'pcm');await pcm.task;check();if(j.failure)throw j.failure;if(pcm.pending||pcm.closed)throw Error('Background PCM incomplete');const kept=hmpPCMKeep(pcm.memoryKey,pcm.samples);const stored=await pcm.cacheTask;if(!kept&&!stored&&pcm.backend!=='IndexedDB WAV cache')limited=true;pcm.close();j.pcm=null;}
        }else if((0,playlist_js_1.isVideoFile)(f)){
            if(!r.video){const v=document.createElement('video'),url=URL.createObjectURL(f),ctrl=j.abort=new AbortController();try{r.video=await new Promise((resolve,reject)=>{const timer=setTimeout(()=>finish(Error('Video metadata timeout')),30000);function finish(e){clearTimeout(timer);v.onloadedmetadata=v.onerror=null;ctrl.signal.removeEventListener('abort',abort);e?reject(e):resolve({duration:v.duration,width:v.videoWidth,height:v.videoHeight});}const abort=()=>finish(new DOMException('Cancelled','AbortError'));ctrl.signal.addEventListener('abort',abort,{once:true});v.onloadedmetadata=()=>finish();v.onerror=()=>finish(Error('Video metadata unavailable'));v.preload='metadata';v.src=url;});}finally{v.removeAttribute('src');v.load();URL.revokeObjectURL(url);j.abort=null;}}check();
        }else if((0,media_view_js_1.isAudioFile)(f)){if(await hmpBgAudio(item,f,r,j,check))limited=true;}
        check();r.done=settings;r.state=limited?'Partially prepared':(hmpIsAudioItem(item)&&!r.audio&&r.analysis)?'Analysed':'Prepared';bgLabel(item,r.state);
    }catch(e){if(!j.cancelled&&e.name!=='AbortError'){r.done=settings;r.audioFailed=true;r.state='Preparation incomplete';bgLabel(item,r.state);console.warn('Background preparation: '+f.name,e);}}
    finally{j.client?.close();j.pcm?.close();if(j.song)(0,mev_cache_js_1.releasePackedMev)(j.song);if(backgroundJob===j)backgroundJob=null;}
}
setInterval(()=>backgroundTick().catch(console.warn),400);

function invalidateAudioPrefetch(){audioPrefetchRevision++;audioPrefetch=null;player.cancelAudioTransition?.();}
function upcomingAudio(){
    if(!player.audioBuffer||!player.playing||loadedEntry!==playlist.current)return null;
    if(!audioPrefetch){const item=playlist.next(Math.random,true);const job=audioPrefetch={item,revision:audioPrefetchRevision,current:loadedEntry,buffer:null};
      if(item&&hmpIsAudioItem(item)&&!hmpSegLikely(item.file)){
        const promise=item.id===loadedEntry?Promise.resolve(player.audioBuffer):hmpPrepared.get(item.file)?.audio?Promise.resolve(hmpPrepared.get(item.file).audio):item.file.arrayBuffer().then(b=>hmpDecodeAudio(b,item.file.size));
        promise.then(buffer=>{if(audioPrefetch===job)job.buffer=buffer;}).catch(e=>{if(audioPrefetch===job)job.failed=true;console.warn('Next audio predecode failed',e);});
      }
    }return audioPrefetch.buffer?audioPrefetch:null;
}
player.onAudioNext=upcomingAudio;
player.onAudioNextValid=job=>audioPrefetch===job&&job.revision===audioPrefetchRevision&&job.current===loadedEntry;
player.onAudioAdvance=job=>{const item=job.item;hmpAudioFiles.set(job.buffer,item.file);audioPrefetch=null;audioPrefetchRevision++;playlist.select(item.id);selectedEntry=loadedEntry=item.id;++mediaGeneration;const token=mediaGeneration;
    clearMetadata();name=item.file.name;rawSong=original=null;lyrics=[];externalLyrics=null; $('seek').max=job.buffer.duration||1;
    spectrum.reset();spectrum.channels=job.buffer.numberOfChannels;spectrum.setWaveSource(hmpAudioWaveSource(job.buffer),false);renderPlaylist();renderBookmarks();conversionUI();status('Playing: '+name);
    showMetadata(item.file,token).catch(console.warn);applySubtitle(item).catch(console.warn);(0,recent_js_1.rememberFile)(item.file).then(refreshRecent).catch(()=>{});
};
const crossfade=$('audio-crossfade'),crossfadeSeconds=$('audio-crossfade-seconds');
try{crossfade.checked=localStorage.getItem('hmp.crossfade')==='true';crossfadeSeconds.value=localStorage.getItem('hmp.crossfadeSeconds')||'3';}catch{}
function applyCrossfade(){player.crossfadeSeconds=crossfade.checked?Math.max(.5,Math.min(12,+crossfadeSeconds.value||3)):0;crossfadeSeconds.disabled=!crossfade.checked;player.cancelAudioTransition?.();try{localStorage.setItem('hmp.crossfade',String(crossfade.checked));localStorage.setItem('hmp.crossfadeSeconds',crossfadeSeconds.value);}catch{}}
crossfade.onchange=crossfadeSeconds.onchange=applyCrossfade;applyCrossfade();
$('music-folder').onchange=e=>{const list=Array.from(e.target.files||[]).filter(f=>hmpFolderKeep(f));e.target.value='';list.sort((a,b)=>(a.webkitRelativePath||a.name).localeCompare(b.webkitRelativePath||b.name,undefined,{numeric:true}));if(list.length)run(()=>files(list));};
let recordingAbort = null;
// Opt-in lyrics option in the transcription dialog (off by default, remembered).
const hmpLyricsUI = (() => {
  const box = $('transcribe-lyrics'), lang = $('lyrics-language'), langRow = $('lyrics-lang-row'), note = $('lyrics-note'), format = $('lyrics-format'), formatRow = $('lyrics-format-row'), sep = $('lyrics-separate-vocals'), sepRow = $('lyrics-separate-row'), device = $('lyrics-device'), deviceRow = $('lyrics-device-row');
  const saves = ['lrc','smi','txt'].map(f => [f, $('save-'+f)]);
  let result = null, voiceOnly = false;
  try { box.checked = localStorage.getItem('hmp.transcribeLyrics') === '1'; const l = localStorage.getItem('hmp.lyricsLanguage'); if (l && Array.from(lang.options).some(o => o.value === l)) lang.value = l; } catch { }
  try { sep.checked=localStorage.getItem('hmp.lyricsSeparate')==='1'; device.value=localStorage.getItem('hmp.speechDevice')==='wasm'?'wasm':'webgpu'; } catch {}
  device.onchange=()=>{try{localStorage.setItem('hmp.speechDevice',device.value);}catch{}};
  sep.onchange=()=>{try{localStorage.setItem('hmp.lyricsSeparate',sep.checked?'1':'0');}catch{}};
  const defaultNote = note.textContent;
  const sync = () => { langRow.style.display = formatRow.style.display = sepRow.style.display = deviceRow.style.display = note.style.display = voiceOnly || box.checked ? '' : 'none'; $('lyrics-checkbox-row').hidden = voiceOnly; note.textContent = voiceOnly ? 'Speech recognition runs locally. First use downloads the speech model. Select a file format and language, then start.' : defaultNote; };
  box.onchange = () => { try { localStorage.setItem('hmp.transcribeLyrics', box.checked ? '1' : '0'); } catch { } sync(); };
  lang.onchange = () => { try { localStorage.setItem('hmp.lyricsLanguage', lang.value); } catch { } };
  sync();
  const download = file => hmpDownloadBlob(file, file.name);
  const exportFile = (r, f) => LyricsTranscriber.toFile(r.lines, r.name, f, {meta:{ti:r.name.replace(/\.[^.]+$/, '')}, language:r.language,clearGaps:true});
  for (const [f, save] of saves) save.onclick = () => { for (const m of document.querySelectorAll('.menu')) m.open = false; if (result) try { download(exportFile(result, f)); } catch (e) { console.warn('Transcription download failed', e); } };
  // The status line is overwritten by playback messages within a second, so lyrics results are also shown in a small banner (click to dismiss).
  let toastTimer = 0;
  const toast = (text, ms) => {
    let t = $('hmp-note');
    if (!t) { t = document.createElement('div'); t.id = 'hmp-note'; t.setAttribute('role', 'status'); t.title = 'Click to dismiss, drag to move';
      t.style.cssText = 'position:fixed;left:50%;bottom:64px;transform:translateX(-50%);max-width:min(80vw,560px);background:#fff3cd;color:#6a4800;padding:8px 14px;border:1px solid #d9c27a;box-shadow:0 2px 8px #0006;z-index:400;font:13px/1.4 Arial,sans-serif;cursor:pointer';
      t.onclick = () => { t.hidden = true; }; document.body.append(t); }
    window.hmpResetWindowPosition?.(t); t.textContent = text; t.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, ms || 15000);
  };
  return {
    toast,
    lock(on) { box.disabled = lang.disabled = format.disabled = sep.disabled = device.disabled = on; },
    options() { return {lyrics:!voiceOnly && box.checked,format:format.value,language:lang.value,separate:sep.checked,speechDevice:device.value}; },
    mode(voice) { voiceOnly = voice; format.value = voice ? "smi" : "lrc"; sync(); },
    restore(o) { if(!voiceOnly) box.checked=!!o.lyrics; format.value=o.format; lang.value=o.language; sep.checked=!!o.separate; device.value=o.speechDevice==='wasm'?'wasm':'webgpu'; sync(); },
    reset() { $('recording-cancel').textContent = 'Cancel'; this.lock(false); },
    offer(r, f) { const file = exportFile(r, f); result = r; for (const [,save] of saves) save.hidden = false; try { download(file); } catch (e) { console.warn('Automatic transcription download failed', e); } return file; },
  };
})();
const tb=$('transcription-backend');try{const stored=localStorage.getItem('hmp.transcriptionBackend');tb.value=['gpu','native','cpu'].includes(stored)?stored:'gpu';}catch{}tb.onchange=()=>{try{localStorage.setItem('hmp.transcriptionBackend',tb.value);}catch{}};
async function hmpGetTranscriptionOptions(batch, signal, message, file) {
    if(batch.options) { hmpLyricsUI.restore(batch.options); return batch.options; }
    const start=$('voice-start');
    message('Choose transcription options for '+file.name+' then press Start transcription.');
    start.hidden=false;
    try{
        await new Promise((resolve,reject)=>{
            const abort=()=>reject(new DOMException('Cancelled','AbortError'));
            if(signal.aborted){abort();return;}
            signal.addEventListener('abort',abort,{once:true});
            start.onclick=()=>{signal.removeEventListener('abort',abort);resolve();};
        });
        signal.throwIfAborted();
        batch.options={...hmpLyricsUI.options(),backend:tb.value};
        return batch.options;
    }finally{start.onclick=null;start.hidden=true;}
}
// Optional source separation uses HMP's existing HT-Demucs worker, after the
// MIDI model releases memory. Render in bounded blocks with context and preserve
// exactly the original 16 kHz timeline. Failure falls back to the original mix.
async function hmpLyricsInput(file,mixed,options,signal,message){
    if(!options.separate)return mixed;
    if(hmpMR.job||hmpMR.detecting){message('Vocal separation busy; using original audio.');return mixed;}
    const job=hmpMR.job={cancelled:false,transcription:true};
    const abort=()=>{if(hmpMR.job===job)hmpMRReset();};
    signal.addEventListener('abort',abort,{once:true});
    try{
        signal.throwIfAborted();
        message('Loading vocal separation model…');
        await hmpMRInit((f,s)=>message(s||'Loading vocal model '+Math.round(f*100)+'%'));
        signal.throwIfAborted();
        const C=globalThis.OfflineAudioContext||globalThis.webkitOfflineAudioContext;
        const buf=await new C(2,1,44100).decodeAudioData(await file.arrayBuffer());
        signal.throwIfAborted();
        const out=new Float32Array(mixed.length),block=24*16000,pad=2*16000;
        for(let from=0;from<out.length;from+=block){
            signal.throwIfAborted();
            const to=Math.min(out.length,from+block),a=Math.max(0,from-pad),b=Math.min(out.length,to+pad);
            const start44=Math.round(a*44100/16000),end44=Math.min(buf.length,Math.round(b*44100/16000));
            if(end44<=start44)throw Error('Empty vocal separation block');
            const [left,right]=await hmpStereo44k(buf,start44,end44-start44);
            signal.throwIfAborted();
            const r=await hmpMRRequest('separate',{left,right},[left.buffer,right.buffer],
              f=>message('Separating vocals '+Math.floor(100*(from+Math.max(0,Math.min(1,f))*(to-from))/out.length)+'%'));
            signal.throwIfAborted();
            if(!r?.vocals?.length||!r.vocals[0]?.length)throw Error('Missing vocal stem');
            const ctx=new C(1,b-a,16000),vb=ctx.createBuffer(r.vocals.length,r.vocals[0].length,44100);
            r.vocals.forEach((v,i)=>vb.copyToChannel(v,i));
            const src=ctx.createBufferSource();src.buffer=vb;src.connect(ctx.destination);src.start();
            const vocal=(await ctx.startRendering()).getChannelData(0);
            signal.throwIfAborted();
            out.set(vocal.subarray(from-a,to-a),from);
        }
        return out;
    }catch(e){
        signal.throwIfAborted();console.warn('Vocal separation failed; using original mix',e);
        message('Vocal separation unavailable; continuing with original audio.');
        hmpLyricsUI.toast('Vocal separation unavailable. Lyrics use the original audio.');
        return mixed;
    }finally{
        signal.removeEventListener('abort',abort);
        if(hmpMR.job===job){hmpMRReset();hmpMR.job=null;}
    }
}
async function hmpTranscribeOne(file,batch={options:null}) { if (!file || recordingAbort) return; cancelBackground(); const controller = recordingAbort = new AbortController(), dialog = $('recording-dialog'); let lyricsCtl = null; hmpLyricsUI.mode(false); hmpLyricsUI.reset(); const message = m => { const q=globalThis.__hmpTranscriptionQueueState; $('recording-status').textContent = (q?.total>1 ? 'Queue '+q.position+'/'+q.total+' · ' : '') + m; const p=dialog.querySelector('progress'), match=m.match(/(\d+)%/); if(match){p.max=100;p.value=Number(match[1]);}else{p.removeAttribute('value');} }; $('recording-cancel').onclick = () => { hmpTranscriptionQueue.length=0; (lyricsCtl || controller).abort(); }; dialog.oncancel = e => { e.preventDefault(); hmpTranscriptionQueue.length=0; (lyricsCtl || controller).abort(); }; message('Preparing ' + file.name + ' …'); dialog.showModal(); try {
    const options=await hmpGetTranscriptionOptions(batch,controller.signal,message,file);
    hmpLyricsUI.lock(true);
    const keepAudio = options.lyrics ? {} : null;
    let midi = await (0, reverse_recording_js_1.reverseRecording)(file, { signal: controller.signal, onStage: message, backend:options.backend, keepAudio16: keepAudio, dynamicsFont: synth.font || await loadDefaultFont().catch(()=>null) });
    controller.signal.throwIfAborted();
    // Optional lyrics step (checkbox in this dialog). The MIDI is finished and safe; nothing is loaded or played until this step ends.
    // Cancel / Esc now stops only the lyrics; if the lyrics fail the MIDI is used without them.
    let transcript = null, output = null, lyricsNote = '', lyricLines = 0, format = options.format;
    if (options.lyrics && keepAudio?.a16) {
        const lc = lyricsCtl = new AbortController();
        $('recording-cancel').textContent = 'Cancel lyrics'; hmpLyricsUI.lock(true);
        try {
            const lyricsAudio=await hmpLyricsInput(file,keepAudio.a16,options,lc.signal,message);
            const r = await reverse_recording_js_1.addLyrics(midi, lyricsAudio, { signal: lc.signal, onStage: message, language: options.language, device:options.speechDevice });
            midi = r.file; transcript = r.transcript; lyricsNote = r.note; lyricLines = r.lines;
        } catch (e) { lyricsNote = 'Lyrics could not be created. The MIDI is ready without lyrics.'; console.warn(e); }
        finally { lyricsCtl = null; $('recording-cancel').textContent = 'Cancel'; hmpLyricsUI.lock(false); }
    }
    if(keepAudio)keepAudio.a16 = null;
    // Downloads must not prevent the transcribed MIDI from being played.
    let downloadError = null;
    try {
        hmpDownloadBlob(midi, midi.name);
    } catch (e) { downloadError = e; console.warn('Automatic MIDI download failed', e); }
    if (transcript) try { output = hmpLyricsUI.offer(transcript, format); } catch (e) { lyricsNote = 'Lyrics were recognized, but the selected output could not be created. The MIDI is ready.'; console.warn(e); }
    const entry = playlist.append([midi], { reversed: true });
    if (output && format !== 'txt') playlist.attach(output);
    renderPlaylist();
    dialog.close();
    // The status line is overwritten by playback messages, so the lyrics result also goes into a banner (shown even if playback then fails).
    if (lyricsNote) hmpLyricsUI.toast(lyricsNote);
    else if (output) hmpLyricsUI.toast('Lyrics added (' + lyricLines + ' lines). Saved ' + midi.name + ' and ' + output.name + '. Other formats are available under File → Tools → Transcribe.', 12000);
    await playEntry(entry.id, true);
    if (downloadError) status('Transcription ready. Automatic download failed; check browser download permissions.');
    else if (lyricsNote) status(lyricsNote);
    else if (output) status('Transcription ready with ' + lyricLines + ' lyric lines. Saved ' + midi.name + ' and ' + output.name + '.');
}
catch (e) {
    if (e.name === 'AbortError')
        status('Audio transcription cancelled');
    else
        error(e);
}
finally {
    recordingAbort = null;
    hmpLyricsUI.reset();
    if (dialog.open)
        dialog.close();
}
}
const hmpIsRecordingAudio=file=>!!file&&/\.(mp3|wav|wave|ogg|oga|opus|flac|m4a|aac|aif|aiff|wma)$/i.test(file.name)&&!/^video\//i.test(file.type||'');
let hmpTranscriptionQueue=[];let hmpTranscriptionQueueRunning=false;
async function hmpVoiceOne(file, batch) {
    if (!file || recordingAbort) return;
    cancelBackground();
    const controller = recordingAbort = new AbortController(), dialog = $('recording-dialog'), start = $('voice-start');
    const signal = controller.signal, cancel = () => { hmpTranscriptionQueue.length=0; controller.abort(); };
    const message = m => { const q=globalThis.__hmpTranscriptionQueueState; $('recording-status').textContent=(q?.total>1?'Queue '+q.position+'/'+q.total+' · ':'')+m; const p=dialog.querySelector('progress'), match=m.match(/(\d+)%/); if(match){p.max=100;p.value=+match[1];}else p.removeAttribute('value'); };
    hmpLyricsUI.mode(true); hmpLyricsUI.reset();
    $('recording-cancel').onclick=cancel; dialog.oncancel=e=>{e.preventDefault();cancel();};
    try {
        message('Select output format for '+file.name); dialog.showModal();
        await hmpGetTranscriptionOptions(batch,signal,message,file);
        signal.throwIfAborted(); start.hidden=true; hmpLyricsUI.lock(true);
        const {format,language}=batch.options;
        message('Decoding audio locally…');
        const a16=await reverse_recording_js_1.decodeVoice(file,signal);
        const lyricsAudio=await hmpLyricsInput(file,a16,batch.options,signal,message);
        const {lines,meta}=await reverse_recording_js_1.transcribeLyrics(lyricsAudio,{signal,onStage:message,language,voiceOnly:true,device:batch.options.speechDevice});
        signal.throwIfAborted();
        if (!lines?.length) { hmpLyricsUI.toast('No speech or lyrics were recognized.'); return; }
        message('Creating '+format.toUpperCase()+' file…');
        const output=hmpLyricsUI.offer({lines,name:file.name,language:meta?.language},format);
        if (format!=='txt') {
            const matched=playlist.attach(output); renderPlaylist();
            const current=matched.find(x=>x.id===playlist.current);
            if(current&&!hmpVisualSession) await applySubtitle(current);
        }
        hmpLyricsUI.toast('Transcription ready: '+output.name+' ('+lines.length+' lines). Other formats are available under File → Tools → Transcribe.');
    } catch(e) { if(signal.aborted||e?.name==='AbortError') status('Voice transcription cancelled'); else error(e); }
    finally { start.onclick=null;start.hidden=true;hmpLyricsUI.mode(false);hmpLyricsUI.lock(false);recordingAbort=null;if(dialog.open)dialog.close(); }
}
async function hmpRunTranscriptionQueue(){if(hmpTranscriptionQueueRunning)return;hmpTranscriptionQueueRunning=true;let position=0;try{while(hmpTranscriptionQueue.length){const job=hmpTranscriptionQueue.shift();position++;globalThis.__hmpTranscriptionQueueState={position,total:position+hmpTranscriptionQueue.length};if(job.voice)await hmpVoiceOne(job.file,job.batch);else await hmpTranscribeOne(job.file,job.batch);}}finally{hmpTranscriptionQueueRunning=false;globalThis.__hmpTranscriptionQueueState=null;}}
$('reverse-recording').onchange=e=>{const files=Array.from(e.target.files||[]).filter(hmpIsRecordingAudio);e.target.value='';if(!files.length)return;const batch={options:null};hmpTranscriptionQueue.push(...files.map(file=>({file,batch,voice:false})));void hmpRunTranscriptionQueue();};
$('voice-recording').onchange=e=>{const files=Array.from(e.target.files||[]).filter(hmpIsRecordingAudio);e.target.value='';if(!files.length)return;const batch={options:null};hmpTranscriptionQueue.push(...files.map(file=>({file,batch,voice:true})));void hmpRunTranscriptionQueue();};
$('stage').ondragover = e => e.preventDefault();
$('bg').onchange = e => { if (bgURL)
    URL.revokeObjectURL(bgURL); if (e.target.files[0])
    $('stage').style.backgroundImage = `url('${bgURL = URL.createObjectURL(e.target.files[0])}')`; };
const recAudioMode = { controls: null, state: 'idle', spec: null, source: null, rate: 0, samples: 0, ana: null };
const HMP_LIVE_ANALYSIS_SECONDS=20, HMP_LIVE_ANALYSIS_STEP=2;
function hmpLiveAnalysisReset(){const a=recAudioMode.ana;if(a?.workers)for(const w of a.workers)w.terminate();recAudioMode.ana=null;}
function hmpLiveAnalysisFeed(mono,rate,endSample){
 if(!mono.length)return;let a=recAudioMode.ana,cap=Math.max(1,Math.round(rate*HMP_LIVE_ANALYSIS_SECONDS));
 if(!a||a.rate!==rate){hmpLiveAnalysisReset();a=recAudioMode.ana={rate,ring:new Float32Array(cap),write:0,count:0,lastAt:0,workers:new Set(),seq:0,latestRequested:0,rev:0,result:null,progress:0,error:null,live:true};}
 for(let i=0;i<mono.length;i++){a.ring[a.write]=mono[i];a.write=(a.write+1)%cap;a.count=Math.min(cap,a.count+1);}
 const now=endSample/rate;if(now-a.lastAt<HMP_LIVE_ANALYSIS_STEP)return;a.lastAt=now;if(!$('audio-analysis').checked||a.workers.size>=2)return;
 const x=new Float32Array(a.count),begin=(a.write-a.count+cap)%cap,first=Math.min(a.count,cap-begin);x.set(a.ring.subarray(begin,begin+first));if(first<a.count)x.set(a.ring.subarray(0,a.count-first),first);
 const offset=(endSample-a.count)/rate,seq=++a.seq;a.latestRequested=seq;a.offset=offset;a.progress=.1;a.error=null;a.rev++;
 const url=URL.createObjectURL(new Blob([HMP_ANALYSIS_WORKER],{type:'text/javascript'})),w=new Worker(url);URL.revokeObjectURL(url);a.workers.add(w);
 const shift=r=>{if(!r)return r;return {...r,duration:offset+r.duration,beats:(r.beats||[]).map(t=>t+offset),chords:(r.chords||[]).map(c=>({...c,start:c.start+offset,end:c.end+offset}))};};
 const finish=()=>{a.workers.delete(w);w.terminate();};
 w.onmessage=e=>{if(recAudioMode.ana!==a)return finish();const d=e.data;if(seq!==a.latestRequested){if(d.ok||d.error)finish();return;}if(d.progress!==undefined){a.progress=d.progress;a.rev++;return;}if(d.partial){a.result=shift(d.partial);a.progress=Math.min(.99,d.partial.cover??.8);a.rev++;return;}if(d.ok){a.result=shift(d.result);a.progress=1;a.rev++;}else {a.error=d.error||'analysis failed';a.rev++;}finish();};
 w.onerror=e=>{if(recAudioMode.ana===a&&seq===a.latestRequested){a.error=e.message||'analysis failed';a.rev++;}finish();};
 w.postMessage({x,rate,opts:{progressive:true},pos:x.length/rate},[x.buffer]);
}
function createRecordSpectrum() {
    const spec = new media_view_js_1.Spectrogram($('rec-audio-spectrum'));
    spec.refFn = spectrum.refFn;
    spec.onerror = error => { if (recAudioMode.controls) $('file-status').textContent = 'Live spectrum: ' + error.message; };
    changeSpectrumView(spec);
    spec.configure(spectrum.config.size, spectrum.config.overlap);
    return spec;
}
player.isRecordingAudio = () => !!recAudioMode.controls;
globalThis.HMPRecVideoPausePlayer = () => player.pause();
globalThis.HMPRecAudioHost = {
    addRecording(file) { if (file) { playlist.append([file]); renderPlaylist(); } },
    enter(controls) {
        if (!recAudioMode.controls) {
            player.pause();
            $('playlist').close();
            recAudioMode.playDisabled = $('play').disabled;
            recAudioMode.stopDisabled = $('stop').disabled;
        }
        recAudioMode.controls = controls;
        document.body.dataset.hmpRecordAudio = '';
        $('rec-audio-exit').hidden = false;
        $('rec-audio-spectrum').hidden = false;
        $('info').textContent = 'Audio recording';
        recAudioMode.spec ??= createRecordSpectrum();
        syncSettingsMode();
    },
    update(state, message, seconds, filename) {
        if (!recAudioMode.controls) return;
        const changed = state !== recAudioMode.state;
        recAudioMode.state = state;
        const busy = state === 'starting' || state === 'finishing';
        const live = state === 'recording' || state === 'paused';
        $('play').disabled = busy;
        $('play').textContent = state === 'recording' ? 'Pause' : state === 'paused' ? 'Resume' : 'Record';
        $('stop').disabled = !live;
        $('stop').textContent = 'Stop';
        $('rec-audio-exit').disabled = state === 'finishing';
        $('clock').textContent = fmt(seconds);
        $('file-status').textContent = filename ? message + ' ' + filename : message;
        if (changed && state === 'starting') {
            recAudioMode.spec?.reset();
            hmpLiveAnalysisReset();
            recAudioMode.source = null;
            recAudioMode.samples = 0;
            const graph = $('rec-audio-spectrum');
            graph.getContext('2d').clearRect(0, 0, graph.width, graph.height);
        }
        if (changed && (state === 'idle' || state === 'done') && recAudioMode.spec) {
            recAudioMode.spec.worker?.terminate();
            recAudioMode.spec.worker = null;
        }
    },
    feed(source, rate, channels, pcm) {
        if (!recAudioMode.controls || !channels) return;
        recAudioMode.spec ??= createRecordSpectrum();
        const spec = recAudioMode.spec;
        if (recAudioMode.source !== source || spec.session?.channels !== channels || recAudioMode.rate !== rate) {
            spec.configure(+$('stftsize').value, +$('stftoverlap').value);
            spec.start(rate, channels, 0, 1, true);
            spec.setWaveSource(new HMPLiveWave(rate,channels));
            recAudioMode.source = source;
            recAudioMode.rate = rate;
            recAudioMode.samples = 0;
        }
        const interleaved = new Int16Array(pcm), count = interleaved.length / channels;
        const planar = Array.from({ length: channels }, () => new Float32Array(count));
        for (let i = 0, k = 0; i < count; i++) for (let ch = 0; ch < channels; ch++) planar[ch][i] = interleaved[k++] / 32768;
        const mono = new Float32Array(count);
        for (let ch = 0; ch < channels; ch++) for (let i = 0; i < count; i++) mono[i] += planar[ch][i] / channels;
        hmpLiveAnalysisFeed(mono, rate, recAudioMode.samples + count);
        spec.waveSource?.append(planar,recAudioMode.samples);
        spec.feed(planar, recAudioMode.samples);
        recAudioMode.samples += count;
    },
    leave() {
        recAudioMode.spec?.reset();
        hmpLiveAnalysisReset();
        recAudioMode.controls = recAudioMode.source = null;
        recAudioMode.samples = 0;
        delete document.body.dataset.hmpRecordAudio;
        $('rec-audio-exit').hidden = true;
        $('rec-audio-spectrum').hidden = true;
        $('play').disabled = recAudioMode.playDisabled;
        $('stop').disabled = recAudioMode.stopDisabled;
        $('stop').textContent = hmpVisualSession ? 'Close' : 'Stop';
        $('play').textContent = 'Play';
        syncSettingsMode();
        conversionUI();
    },
};
$('rec-audio-exit').onclick = () => recAudioMode.controls?.exit();
$('play').onclick = () => recAudioMode.controls ? recAudioMode.controls.toggle() : (player.playing || player.starting || player.renderAbort || player.liveStream) ? player.pause() : run(async () => { if (!player.song)
    return; if (player.segmentedMedia) return player.play(); if (!player.audioBuffer && !player.video) {
    if (!synth.font)
        await initFont;
    if (!synth.font)
        throw Error('An SF2 soundfont is required.');
} if (!player.audioBuffer && !player.video && player.output && hmpReverse())
    throw Error('External MIDI reverse playback is unsupported. Select PCM.'); if (!player.audioBuffer && !player.video && player.output && player.song && !player.song.mevClient)
    await prepareMev(player.song); await player.play(); });
// Narrow hook for hmpMidiBridge (score panel): the app's player/synth live in this module, the bridge is outside it.
exports.scoreBridge = {
    player, synth, unlockAudio, restart: hmpRestartTime,
    busy: () => !!(player.playing || player.starting || player.renderAbort || player.liveStream),
    renderPcm: (o) => hmpScoreRenderPcm(o),
    release: () => { for (const x of playlist.items.filter(x => x.internal)) playlist.remove(x.id); renderPlaylist(); },
    press: async () => { sheetGateBypass = true; try { return await $('play').onclick(); } finally { sheetGateBypass = false; } },
};
$('stop').onclick = async () => {
    if (recAudioMode.controls) { recAudioMode.controls.stop(); return; }
    if (hmpVisualSession) {
        if (!await hmpConfirmDiscard()) return;
        cancelMediaLoad();
        name = '';
        $('seek').max = 1;
        status('Ready');
        return;
    }
    player.pause(); player.seek(hmpRestartTime());
};
$('replay').onclick = () => { player.pause(); player.seek(hmpRestartTime()); run(() => player.play()); };
$('next').onclick = () => run(async () => { if (!await hmpExitEditingModes()) return; const next = playlist.next(); if (next)
    await playEntry(next.id, true); });
// One end-of-track path for every player type (MIDI clock, decoded audio, video element, segmented large-file engine).
// hmpEndFired makes it fire once per play session; the watchdog below calls it when a player stopped at the very end without
// reporting it (an engine error near the end, a throttled background tab, a missed event) so auto-advance can never stall.
let hmpEndFired = false, hmpEndWasPlaying = false, hmpEndWasAt = 0;
async function hmpAutoAdvance() {
    if (hmpEndFired) return; hmpEndFired = true;
    if (recAudioMode.controls || !await hmpExitEditingModes({ portable: false })) return;
    try { await unlockAudio(); } catch { }
    let next = audioPrefetch?.item || playlist.next(Math.random, true); const skipped = [];
    for (let tries = 0; next && tries < playlist.items.length; tries++) {
        let result; try { result = await playEntry(next.id, true); } catch (e) { console.warn('Playlist item failed', e); result = 'failed'; }
        if (result !== 'failed') break;
        skipped.push(next.file.name); next = playlist.next(Math.random, true);
    }
    if (skipped.length) { console.warn('Playlist skipped unplayable: ' + skipped.join(', ')); if (playlist.current && !player.playing && !player.starting && !next) status('Could not play ' + skipped.join(', ') + '. The playlist has stopped.'); else status('Skipped ' + skipped.join(', ') + ' because it could not be played.'); }
}
player.onended = () => run(hmpAutoAdvance);
function hmpEndWatch() {
    const playing = !!player.playing, dur = +$('seek').max || 0, t = +player.time || 0;
    if (playing) { hmpEndFired = false; hmpEndWasPlaying = true; hmpEndWasAt = t; return; }
    if (hmpEndWasPlaying && !player.starting && !hmpEndFired && dur > 0 && loadedEntry === playlist.current && t >= dur - 0.35 && hmpEndWasAt >= dur - 2) run(hmpAutoAdvance);
    hmpEndWasPlaying = false;
}
setInterval(hmpEndWatch, 250); document.addEventListener('visibilitychange', hmpEndWatch);
$('back').onclick = () => hmpTransportSeek(hmpDisplayTime(player.time) - 10);
$('forward').onclick = () => hmpTransportSeek(hmpDisplayTime(player.time) + 10);
$('seek').oninput = e => hmpTransportSeek(+e.target.value);
$('speed').onchange = e => run(async () => {
    if (e.target.validity?.badInput || e.target.value.trim() === '') {
        if (!playbackCurves.get(playbackCurveFile())?.speed?.length) e.target.value = String(player.signedSpeed * 100);
        playbackDirty.delete('speed');
        return;
    }
    const value = Number(e.target.value) / 100;
    const editedGraph = playbackDirty.delete('speed');
    // Reverse is a constant speed; suspend rather than delete an existing forward curve.
    const cleared = value<0||player.signedSpeed<0 ? false : clearPlaybackCurve('speed') || editedGraph;
    if (cleared && value === player.signedSpeed) {
        if (value > 0 && player.video && !player.segmentedMedia) return player.setSpeed(value);
        await restartCurvePlayback();
    }
    return hmpSetSignedSpeed(value);
});
$('pitch').onchange = e => run(() => {
    if (e.target.validity?.badInput || e.target.value.trim() === '') return;
    clearPlaybackCurve('pitch');
    return player.setPitch(Math.max(-48, Math.min(48, (+e.target.value || 0))));
});
function applyPlaybackVolume(value) {
    const v = Math.max(-1, Math.min(1, Number(value) || 0));
    // Negative gain keeps the level and reverses waveform phase.
    synth.master.gain.value = v;
    if (player.video && !player.videoSource) player.video.volume = Math.abs(v);
}
$('volume').oninput = e => { clearPlaybackCurve('volume'); applyPlaybackVolume(+e.target.value); };
$('media-balance').oninput = e => { clearPlaybackCurve('media-balance'); const v = +e.target.value; $('media-balance-value').textContent = (v > 0 ? '+' : '') + v; player.setMediaBalance(v); };
const updateMediaEffects = event => {
    const cleared = event?.target && clearPlaybackCurve(event.target.id);
    const curves = playbackCurves.get(playbackCurveFile());
    const chorus = event?.target?.id !== 'media-chorus' && curves?.['media-chorus']?.length
        ? player.mediaChorus : +$('media-chorus').value;
    const reverb = event?.target?.id !== 'media-reverb' && curves?.['media-reverb']?.length
        ? player.mediaReverb : +$('media-reverb').value;
    player.setMediaEffects(chorus, reverb);
    $('media-chorus-value').textContent = $('media-chorus').value + '%';
    $('media-reverb-value').textContent = $('media-reverb').value + '%';
    if (cleared) run(restartCurvePlayback);
};
$('media-chorus').oninput = $('media-reverb').oninput = updateMediaEffects;
$('media-noise').oninput = e => { clearPlaybackCurve('media-noise'); player.setMediaNoise(+e.target.value); $('media-noise-value').textContent = e.target.value + '%'; };
const eqEditor = new eq_editor_js_1.EQEditor($('media-eq'), points => player.setMediaEQ(points));
$('media-eq-reset').onclick = () => eqEditor.reset();
$('extended').onchange = e => view.extended = e.target.checked;
$('span').onchange = e => { view.span = Math.max(1, Math.min(15, Number(e.target.value) || 15)); e.target.value = view.span; };
$('front').onclick = () => { view.pitch = 0; view.yaw = 0; view.roll = 0; };
$('angle').onclick = () => view.pitch = .55;
$('reset').onclick = () => { Object.assign(view, { pitch: .55, yaw: 0, roll: 0, zoom: 1, x: 0, y: -.35, stretch: [1, 2, 1], upper: 1, lower: 1 }); syncCamera(); };
synth.midiStereoMode=$('midi-stereo-mode').value;$('midi-stereo-mode').onchange=e=>player.change(()=>synth.midiStereoMode=e.target.value);$('mirror').onchange = e => { view.mirror = e.target.checked; player.change(() => synth.mirror = view.mirror); };
$('mixchannel').add(new Option('*', '*'));
for (let i = 0; i < 16; i++)
    for (const id of ['channel', 'mixchannel'])
        $(id).add(new Option(i + 1, i));
$('mixchannel').selectedIndex = 0;
$('color').oninput = e => { let v = e.target.value; view.colors[+$('channel').value] = [1, 3, 5].map(i => parseInt(v.slice(i, i + 2), 16) / 255); };
$('channel').onchange = () => { $('color').value = '#' + view.colors[+$('channel').value].map(v => Math.round(v * 255).toString(16).padStart(2, '0')).join(''); };
const mixerFields = [['pitch', 'pitch (keyshift)', -96, 96], ['ratio', 'pitch (%)', 1, 500], ['volume', 'volume (%)', 0, 500], ['bank', 'bank', -1, 16383], ['program', 'program (129=default)', 0, 129], ['bass', 'vol.bass', 0, 500], ['mid', 'vol.mid', 0, 500], ['treble', 'vol.trib', 0, 500], ['reverb', 'reverb', -127, 127], ['chorus', 'chorus', -127, 127], ['modulation', 'modulation', -16383, 16383], ['mute', 'mute']];
const MIXED = Symbol('mixed');
function field(parent, key, label, min, max, read, write, skipBlank) { const wrap = document.createElement('label'), input = document.createElement('input'); wrap.textContent = label + ' '; input.id = 'field_' + key; input.type = min === undefined ? 'checkbox' : 'number'; if (min !== undefined) {
    input.min = min;
    input.max = max;
    input.step = 'any';
    const v = read();
    input.value = v === MIXED ? '' : v;
}
else {
    const v = read();
    input.checked = v === MIXED ? false : v;
    input.indeterminate = v === MIXED;
}
input.onchange = () => { if (skipBlank && min !== undefined && input.value.trim() === '') { const v = read(); input.value = v === MIXED ? '' : v; return; } write(min === undefined ? input.checked : Math.min(max, Math.max(min, Number(input.value) || 0))); }; wrap.append(input); parent.append(wrap); return input; }
function mixUI() { $('mixer').replaceChildren(); const sel = $('mixchannel').value, all = sel === '*';
    const targets = key => all ? synth.options.filter((_, i) => i !== 9 || (key !== 'pitch' && key !== 'ratio')) : [synth.options[+sel]];
    for (const [key, label, min, max] of mixerFields)
        field($('mixer'), key, label, min, max, () => { const t = targets(key); return t.every(o => o[key] === t[0][key]) ? t[0][key] : MIXED; }, v => player.change(() => { for (const o of targets(key)) o[key] = v; }), all); }
$('mixchannel').onchange = mixUI;
mixUI();
const cameraFields = [['pitch', 'pitch', -360, 360], ['yaw', 'yaw', -360, 360], ['roll', 'roll', -360, 360], ['x', 'viewer x', -5, 5], ['y', 'viewer y', -5, 5], ['zoom', 'viewer z', .1, 10], ['stretch0', 'x stretch', .1, 10], ['stretch1', 'y stretch', .1, 10], ['stretch2', 'z stretch', .1, 10], ['upper', 'upper', .1, 10], ['lower', 'lower', .1, 10]];
const readCam = k => k.startsWith('stretch') ? view.stretch[+k.at(-1)] : ['pitch', 'yaw', 'roll'].includes(k) ? view[k] * 180 / Math.PI : view[k];
const writeCam = (k, v) => k.startsWith('stretch') ? view.stretch[+k.at(-1)] = v : view[k] = ['pitch', 'yaw', 'roll'].includes(k) ? v * Math.PI / 180 : v;
for (const [key, label, min, max] of cameraFields)
    field($('camera'), 'cam_' + key, label, min, max, () => readCam(key), v => writeCam(key, v));
function syncCamera() { for (const [k] of cameraFields)
    $('field_cam_' + k).value = readCam(k); }
$('tuning').onchange = e => player.change(() => synth.tuning = e.target.value);
$('reference').onchange = e => player.change(() => synth.reference = Math.max(20, Math.min(2000, +e.target.value || 440)));
$('pcm').onclick = () => run(async () => { if (player.output)
    throw Error('PCM playback requires internal audio output.'); if (!original)
    throw Error('Open a MIDI file first.'); player.pause(); if (player.realtimeMode)
    player.invalidatePCM(); player.realtimeMode = false; $('midioutput').value = ''; player.pcm = null; player.pos = 0; await player.play(); });
$('autoTuning').onchange = e => player.change(() => synth.autoTuning = e.target.checked);
$('clearfont').onclick = () => player.change(() => { synth.font = defaultFont; font = defaultFont ? 'gm.sf2 (Default GM)' : ''; });
$('resetplay').onclick = () => run(async()=>{
    const clearedSpeed = clearPlaybackCurve('speed');
    clearPlaybackCurve('pitch');
    clearPlaybackCurve('volume');
    if (clearedSpeed && player.signedSpeed === 1) await restartCurvePlayback();
    await hmpSetSignedSpeed(1);
    await player.setPitch(0);
    if (hmpMediaKind() === 'midi')
        await player.change(() => { synth.options = Array.from({ length: 16 }, extras_js_1.channelDefaults); });
    applyPlaybackVolume(1);
    $('pitch').value = 0; $('speed').value = 100; $('volume').value = 1; $('mixchannel').value = '*'; mixUI();
});
$('cancelwav').onclick = () => { if(codecLoadAbort||videoLoadAbort){cancelMediaLoad();status('Media decoding cancelled');return;}if (vocalJob?.client) {
    clearVocal();
    player.pause();
    $('vocal-status').textContent = 'Singing cancelled';
} if (sheet.pending) {
    player.pause();
    sheet.close();
    $('load-progress').hidden = true;
    status('Score preparation cancelled');
    conversionUI();
    if (!loadClient)
        return;
} if (loadClient) {
    cancelMediaLoad();
    $('load-progress').hidden = true;
    status('MIDI loading cancelled');
} activeConversion?.controller.abort(); };
$('wav').onclick = () => run(async () => {
    if(player.video){const file=playlist.items.find(x=>x.id===loadedEntry)?.file;if(!file)throw Error('Video file unavailable'); const token=mediaGeneration; await convert('Video audio WAV export',async signal=>{const C=globalThis.OfflineAudioContext,decoder=new C(2,1,+$('rate').value);let audio;try{audio=await decoder.decodeAudioData(await file.arrayBuffer());}catch(e){signal.throwIfAborted();const b=await decodeFallback(file,false,signal);audio=await decoder.decodeAudioData(await b.arrayBuffer());}signal.throwIfAborted();if(token!==mediaGeneration)throw new DOMException('Cancelled','AbortError');const bytes=await (0,wav_export_js_1.encodeWavAsync)(audio,{},signal);const url=URL.createObjectURL(new Blob([bytes],{type:'audio/wav'})),a=document.createElement('a');a.href=url;a.download=file.name.replace(/\.[^.]+$/,'')+'.wav';a.click();setTimeout(()=>URL.revokeObjectURL(url),60000);});return;}
    const filename = name.replace(/\.midi?$/i, '') + '.wav';
    const blob = await hmpRenderMidiWav().catch(e => { if (e.name !== "AbortError") throw e; });
    if (blob) hmpDownloadLegacyExport(blob, filename);
});
// Score audio export: renders a MIDI Blob with the app's own synth settings (speed 1, pitch 0, stereo, master on) WITHOUT touching the loaded song/player.
// Same bounded-memory worker pool as exportStreaming; 16384-frame chunks are pushed to onChunk and awaited (backpressure). Memory stays O(chunk).
async function hmpScoreRenderPcm({ midi, rate, signal, onChunk }) {
    rate = rate === 48000 ? 48000 : 44100; signal?.throwIfAborted();
    if (!(midi instanceof Blob) || !midi.size) throw Error('There is nothing to export yet.');
    const file = new File([midi], 'score.mid', { type: 'audio/midi' });
    // The idle preload of the loaded song is speculative: give the export priority (same rule as Save As), then wait for it to let go.
    if (activeConversion?.speculative && !player.playing && !player.starting && !player.liveStream) { activeConversion.controller.abort(); for (let i = 0; i < 200 && activeConversion; i++) await new Promise(r => setTimeout(r, 10)); }
    return convert('Score audio export', async sig => {
        const wasm = await (await embeddedFetch("wasm/core.wasm", { signal: sig })).arrayBuffer();
        const client = new mev_client_js_1.MevClient(makeWorker("large-midi-worker.js")); let result;
        try { result = (await Promise.race([client.request('scan', { file, wasm, rate: mev_cache_js_1.MEV_CLOCK, prepareMev: false }, () => { }), new Promise((_, rj) => sig.addEventListener('abort', () => rj(sig.reason), { once: true }))])).result; } finally { client.close(); }
        sig.throwIfAborted();
        const song = { ...result, file, streaming: true, notes: [], events: [], visualRuns: [], reverse: false };
        const pool = new large_pcm_js_1.PCMWorkers(), abort = () => pool.close(); sig.addEventListener('abort', abort, { once: true });
        try {
            const opts = { ...(0, large_pcm_js_1.synthesisOptions)(synth, rate, 1, 0, 0, song.duration, 'pcm'), stereo: true };
            const { remaining } = await pool.init(song, synth, opts, wasm, p => status(`Encoding MIDI events ${(p * 100).toFixed(1)}%`));
            const gain = synth.master.gain.value;
            for (let i = 0; i < remaining;) {
                sig.throwIfAborted();
                const { result: c } = await pool.chunk(Math.min(16384, remaining - i), false);
                if (!c.length) break;
                for (let j = 0; j < c.length; j++) { const v = c[j] * gain; c[j] = v > 1 ? 1 : v < -1 ? -1 : v; }
                i += c.length / 2; await onChunk(c);
                status(`Audio export ${(i / remaining * 100).toFixed(1)}% · ${pool.clients.length} workers`);
            }
        } finally { sig.removeEventListener('abort', abort); abort(); }
    }, signal);
}
function hmpDownloadLegacyExport(blob, filename) { hmpDownloadBlob(blob, filename); }
async function hmpRenderMidiWav(externalSignal) {
    if (!original) throw Error('Open a MIDI file first.');
    externalSignal?.throwIfAborted();
    // The idle preload is speculative. Give Save As priority without
    // interrupting a playback render or another explicit conversion.
    if (externalSignal && activeConversion?.speculative && !player.playing && !player.starting && !player.liveStream)
        activeConversion.controller.abort();
    const rate = +$('rate').value, source = original;
    return convert('WAV export', async signal => {
        const audio = source.streaming ? await exportStreaming(source, rate, signal) : await (0, audio_render_js_1.renderSong)(source, synth, rate, player.speed, player.pitch, hmpReverse(), true, +$('wavchannels').value, signal);
        signal.throwIfAborted();
        const bytes = await (0, wav_export_js_1.encodeWavAsync)(audio, { hmpPCM: !!synth.font?.rawBuffer }, signal);
        signal.throwIfAborted();
        return new Blob([bytes], { type: 'audio/wav' });
    }, externalSignal);
}
$('save').onclick = () => run(() => { const text = JSON.stringify({ camera: Object.fromEntries(cameraFields.map(([k]) => [k, readCam(k)])), colors: view.colors, options: synth.options, tuning: synth.tuning, reference: synth.reference, mirror: view.mirror, scoreOptions: sheet.scoreOptions }); try { localStorage.setItem('hmp.settings', text); } catch { status('Settings could not be saved: this browser does not allow this page to store them.'); return; } status('Settings saved.'); });
$('restore').onclick = () => run(() => { let data = null; try { data = JSON.parse(localStorage.getItem('hmp.settings') || 'null'); } catch { } if (!data || typeof data.camera !== 'object' || !data.camera || !data.options) {
    status('No saved settings were found. Use Save settings first.'); return; } for (const [k, v] of Object.entries(data.camera))
    writeCam(k, v); view.colors = data.colors; view.mirror = data.mirror; synth.mirror = data.mirror; $('mirror').checked = data.mirror; player.change(() => { synth.options = data.options; synth.tuning = data.tuning; synth.reference = data.reference; }); $('tuning').value = synth.tuning; $('reference').value = synth.reference; syncCamera(); mixUI(); writeScoreGroups(data.scoreOptions?.groups); $('score-chords').checked=data.scoreOptions?.chords!==false;$('notation-details-threshold').value=data.scoreOptions?.notationThreshold??readNotationThreshold();$('notation-details-threshold').value=readNotationThreshold();applyScoreOptions(); });
document.addEventListener('keydown', e => { if (e.target?.isContentEditable || document.querySelector('dialog[open]:not(#playlist):not(.hmp-offline-banner)') || (e.code === 'Escape' ? /INPUT|SELECT|TEXTAREA/ : /INPUT|SELECT|BUTTON|TEXTAREA/).test(e.target.tagName))
    return;
    if (recAudioMode.controls) {
        const key = e.code;
        if (['Space', 'KeyP', 'KeyA', 'KeyS', 'Escape'].includes(key)) e.preventDefault();
        if (key === 'Space' || (key === 'KeyP' && recAudioMode.state !== 'recording') ||
            (key === 'KeyA' && recAudioMode.state === 'recording')) $('play').click();
        else if (key === 'KeyS') $('stop').click();
        else if (key === 'Escape') $('rec-audio-exit').click();
        return;
    }
    const actions = { Space: () => $('play').click(), KeyP: () => { if (!hmpVisualSession) run(() => player.play()); }, KeyA: () => { if (!hmpVisualSession) player.pause(); }, KeyS: () => $('stop').click(), KeyR: () => $('replay').click(), ArrowLeft: () => $('back').click(), ArrowRight: () => $('forward').click(), Escape: () => { if (!hmpVisualSession) $('stop').click(); }, Digit9: () => { $('pitch').value = player.pitch + 1; $('pitch').onchange({ target: $('pitch') }); }, Digit0: () => { $('pitch').value = player.pitch - 1; $('pitch').onchange({ target: $('pitch') }); }, ArrowUp: () => { $('volume').value = Math.min(1, +$('volume').value + .05); $('volume').oninput({ target: $('volume') }); }, ArrowDown: () => { $('volume').value = Math.max(0, +$('volume').value - .05); $('volume').oninput({ target: $('volume') }); }, KeyI: () => $('bg').click(), KeyG: () => $('graphic').showModal(), Digit7: () => $('forward').click(), Digit8: () => $('back').click(), Minus: () => { $('speed').value = Math.min(500, +$('speed').value + 10); $('speed').onchange({ target: $('speed') }); }, Equal: () => { $('speed').value = Math.max(10, +$('speed').value - 10); $('speed').onchange({ target: $('speed') }); } }; if (actions[e.code]) {
    e.preventDefault();
    actions[e.code]();
} });
// Settings follows the loaded media type; audio settings never change MIDI synthesis.
// ---- media-type filter for the Settings, Graphic and Play Settings dialogs and their menu entries. Rows carry
// data-media tokens; a row whose tokens do not fit the loaded media gets class hmp-nomedia (display:none !important).
// Nothing is removed or disabled, so the state logic (hidden / disabled) keeps working. Nothing loaded = no type filter.
function hmpMediaKind() {
    if (recAudioMode.controls) return 'audio';
    if (hmpVisualSession) return hmpVisualSession.kind;
    const seg = player.segmentedMedia;
    if (player.video || seg?.video || hmpVideoPromoting) return 'video';
    if (player.audioBuffer || seg) return 'audio';
    if (player.song) return 'midi';
    return 'nothing';
}
function hmpSettingsVisibility() {
    const recording = !!recAudioMode.controls, kind = hmpMediaKind(), seg = !recording && !!player.segmentedMedia, all = kind === 'nothing';
    const imageControls = $('image-graphic-controls');
    if (imageControls) imageControls.hidden = kind !== 'image';
    const use = {
        midi: kind === 'midi', audio: kind === 'audio', video: kind === 'video', image: kind === 'image', document: kind === 'document', cad: kind === 'cad',
        playback: kind === 'midi' || kind === 'audio' || kind === 'video', // speed, pitch, volume, balance, stage text, subtitles
        sfx: kind === 'midi' || kind === 'audio' || (kind === 'video' && seg), // noise, EQ, compressor (effects chain)
        spectrum: kind === 'audio' || (kind === 'video' && seg) || !!hmpMidiSpectrumMode(), // FFT spectrum / STFT / analysis
        audiobuf: kind === 'audio' && !seg && !recording, // whole-file audio only (album art, MR detection)
    };
    const shown = el => !el.hidden && !el.classList.contains('hmp-nomedia');
    for (const el of document.querySelectorAll('[data-media]')) el.classList.toggle('hmp-nomedia', !all && !el.dataset.media.split(' ').some(t => use[t]));
    for (const g of document.querySelectorAll('[data-media-group]')) g.classList.toggle('hmp-nomedia', !all && ![...g.querySelectorAll('[data-media]')].some(shown));
}
function syncSettingsMode() { hmpSyncQuickVocal(); hmpSyncAutomationButton(); const recording = !!recAudioMode.controls, audio = recording || !!player.audioBuffer || !!player.segmentedMedia, video = !recording && !!(player.video||player.segmentedMedia?.video||hmpVideoPromoting), locked = video && player.playing; const media = audio || video; $('playsettings').dataset.mode = media ? 'media' : 'midi'; $('midi-play-controls').hidden = media; $('media-balance-row').hidden = false; $('media-chorus-row').hidden = $('media-reverb-row').hidden = false; $('media-noise-row').hidden = video; $('media-eq-row').hidden = video; $('pitch').disabled = false; $('pitch').title = ''; $('media-compressor-row').hidden = video; $('media-compressor-settings').hidden = video || !$('media-compressor').checked; hmpMidiFxSync(); $('video-color-controls').hidden = !video; $('midi-graphic-mode').hidden = media; hmpBgSync(media); hmpHudSync(media); { const sp = audio || (!video && !!player.song && $('graphic-mode').value === 'spectrogram'), el = $('spectrum-scale-row'), disp = sp ? '' : 'none'; if (el.style.display !== disp) el.style.display = disp; } $('sheet-staff-groups').hidden=media||$('graphic-mode').value!=='sheet'; $('fall-controls').hidden = media || $('graphic-mode').value !== 'fall'; const mode = audio ? 'audio' : 'midi'; $('settings').dataset.mode = mode; $('midi-settings').hidden = audio; $('vocal-settings').hidden = media; $('stft-settings').hidden = !audio && !hmpMidiSpectrumMode(); hmpSettingsVisibility();
    for (const b of document.querySelectorAll('[data-dialog="settings"]'))
    b.disabled = locked; if (locked && $('settings').open)
    $('settings').close(); }
player.onAudioStart = (rate, channels, position, speed, stream = player.mediaStream) => {
    if (hmpMCActive() || (hmpSeekActive()&&player.audioBuffer)) return;
    spectrum.start(rate, channels, position, speed, !!stream?.clock);
    if (stream?.clock) spectrum.session.timeAt = elapsed => stream.clock.source(stream.outputStart + elapsed);
};
player.onAudioPCM = (data, offset) => { if (!hmpMCActive()&&!(hmpSeekActive()&&player.audioBuffer)) spectrum.feed(data, offset); };
spectrum.onerror = error;
function changeSTFT() { try {
    spectrum.configure(+$('stftsize').value, +$('stftoverlap').value);
    recAudioMode.spec?.configure(+$('stftsize').value, +$('stftoverlap').value);
    $('stftoverlap').setCustomValidity('');
}
catch (e) {
    $('stftoverlap').setCustomValidity(e.message);
    $('stftoverlap').reportValidity();
} }
$('stftsize').onchange = changeSTFT;
$('stftoverlap').onchange = changeSTFT;
try { const sv = localStorage.getItem('hmp.spectrumScale'); if (sv === 'linear' || sv === 'wave') { $('spectrum-scale').value = sv; spectrum.setScale(sv); } } catch { }
$('spectrum-scale').onchange = () => { const v = ['linear', 'wave'].includes($('spectrum-scale').value) ? $('spectrum-scale').value : 'log'; spectrum.setScale(v); if (recAudioMode.spec) changeSpectrumView(recAudioMode.spec); hmpPeakUI(); try { localStorage.setItem('hmp.spectrumScale', v); } catch { } };
spectrum.refFn = () => synth.reference || 440;
try { if (localStorage.getItem('hmp.spectrumPeaks') === 'true') { $('spectrum-peaks').checked = true; spectrum.setPeaks(true); } if (localStorage.getItem('hmp.peakLabel') === 'note') { $('spectrum-peak-label').value = 'note'; spectrum.setPeakLabel('note'); } } catch { }
const hmpPeakUI = () => { const wave = spectrum.display === 'wave', pk = $('spectrum-peaks'); pk.disabled = wave; for (const el of [pk, pk.parentElement]) el.title = wave ? 'Peak detection needs a frequency view' : ''; $('spectrum-peak-label').disabled = wave || !pk.checked; }; hmpPeakUI();
$('spectrum-peaks').onchange = () => { const on = $('spectrum-peaks').checked; spectrum.setPeaks(on); recAudioMode.spec?.setPeaks(on); hmpPeakUI(); try { localStorage.setItem('hmp.spectrumPeaks', String(on)); } catch { } };
$('spectrum-peak-label').onchange = () => { const v = $('spectrum-peak-label').value === 'note' ? 'note' : 'freq'; spectrum.setPeakLabel(v); recAudioMode.spec?.setPeakLabel(v); try { localStorage.setItem('hmp.peakLabel', v); } catch { } };
function changeSpectrumView(spec) {
    spec.setScale(spectrum.display === 'wave' ? 'wave' : spectrum.scale);
    spec.setPeaks(spectrum.peaksOn);
    spec.setPeakLabel(spectrum.peakLabel);
}
const fmt = t => {
    const total = Math.floor(t), days = Math.floor(total / 86400);
    const hours = Math.floor(total / 3600) % 24, minutes = Math.floor(total / 60) % 60;
    const pad = value => String(value).padStart(2, '0');
    const rest = pad(minutes) + ':' + pad(total % 60);
    if (days) return days + 'd ' + pad(hours) + ':' + rest;
    return hours ? hours + ':' + rest : minutes + ':' + pad(total % 60);
};
let lyricSong, embedded = [], noteTimes = [];
const hmpSetText = (el, v) => { v = String(v); if (el.textContent !== v)
    el.textContent = v; };
const hmpSetStyle = (el, o) => { for (const k in o)
    if (el.style[k] !== o[k])
        el.style[k] = o[k]; };
// ---- Stage text (unit AA): which items the time text shows, note density (NPS), dragging, background image rule.
const hmpHud = { time: true, count: true, density: true };
try { const o = JSON.parse(localStorage.getItem('hmp.hudItems') || 'null'); if (o) for (const k in hmpHud) if (typeof o[k] === 'boolean') hmpHud[k] = o[k]; } catch { }
const hmpHudBox = { time: $('hud-time'), count: $('hud-count'), density: $('hud-density') };
for (const k in hmpHudBox) {
    hmpHudBox[k].checked = hmpHud[k];
    hmpHudBox[k].addEventListener('change', () => { hmpHud[k] = hmpHudBox[k].checked; try { localStorage.setItem('hmp.hudItems', JSON.stringify(hmpHud)); } catch { } });
}
// Positions: Text x/y (time text) and subtitle x/y (empty = auto) are percentages of the stage; persisted on every change.
const hmpPosFields = ['textx', 'texty', 'subx', 'suby'];
try { const o = JSON.parse(localStorage.getItem('hmp.hudPos') || 'null'); if (o) for (const k of hmpPosFields) if (k in o && (o[k] === '' ? k.startsWith('sub') : Number.isFinite(parseFloat(o[k])))) $(k).value = o[k]; } catch { }
const hmpPosSave = () => { try { localStorage.setItem('hmp.hudPos', JSON.stringify(Object.fromEntries(hmpPosFields.map(k => [k, $(k).value])))); } catch { } };
for (const k of hmpPosFields) $(k).addEventListener('input', hmpPosSave);
$('subpos-auto').onclick = () => { $('subx').value = ''; $('suby').value = ''; hmpPosSave(); };
const hmpPct = (v, def) => { v = parseFloat(v); return Number.isFinite(v) ? Math.max(0, Math.min(100, v)) : def; };
const hmpStyleC = (el, o) => { const c = el._hs || (el._hs = {}); for (const k in o) if (c[k] !== o[k]) { c[k] = o[k]; el.style[k] = o[k]; } };
// Background image: offered and drawn only for a loaded MIDI in 3D Fall.
function hmpBgSync(media) {
    const ok = !media && !!player.song && $('graphic-mode').value === 'fall', cmd = $('bg-command');
    if (cmd.hidden === ok) { cmd.hidden = !ok; $('bg').disabled = !ok; $('stage').toggleAttribute('data-bgok', ok); }
}
function hmpHudSync(media) {
    for (const k of ['count', 'density']) { const b = hmpHudBox[k]; if (b.disabled !== media) { b.disabled = media; b.parentElement.style.opacity = media ? '.5' : ''; } }
}
// Note density: notes per second = note-ons in the last second of playback.  At speed s one second of playback is s seconds of
// song time, so the window is [t - s, t].  Reverse plays the file backwards: the window is [d - t, d - t + s] in file time.
// song.onsetBins holds the note-on count of every 100 ms of the file (built by the MIDI scan); onsetPrefix is its running sum,
// built once, so a frame is two lookups however many notes the file has.  Linear inside a bin.
function hmpOnsetPrefix(song) {
    if (song.onsetPrefix) return song.onsetPrefix;
    const b = song.onsetBins; if (!b) return null;
    const P = new Float64Array(b.length + 1); for (let i = 0; i < b.length; i++) P[i + 1] = P[i] + b[i]; P.rate = song.onsetRate || 10;
    return song.onsetPrefix = P;
}
function hmpOnsetCum(P, x) { if (!(x > 0)) return 0; const n = P.length - 1, f = x * (P.rate || 10), i = Math.floor(f); return i >= n ? P[n] : P[i] + (P[i + 1] - P[i]) * (f - i); }
function hmpNps(song, t, speed) {
    const P = hmpOnsetPrefix(song); if (!P) return null;
    const w = Math.max(.1, +speed || 1);
    if (song.reverse) { const x = Math.max(0, song.duration - t); return hmpOnsetCum(P, x + w) - hmpOnsetCum(P, x); }
    return hmpOnsetCum(P, t) - hmpOnsetCum(P, t - w);
}
// Notes counter in Sheet mode: the score's own per-frame counts when the score (or its first pages) exists. A very long file may have no score
// at all (it is too big to engrave), and then the counter was stuck at 0: use the note-on histogram of the scan instead (exact at bin edges,
// linear inside a bin, so within the notes of one bin; the HUD marks it with a tilde). No new memory: the same running sum the NPS meter uses.
function hmpSheetCount(song, st) {
    if (!sheet.win && (sheet.pages || sheet.part?.n)) { song.countApprox = false; return sheet.pages ? sheet.countAt(st) : sheet.partCountAt(st); }
    const P = hmpOnsetPrefix(song); if (!P) { if (song.streaming) hmpDensityLoad(song); return 0; }
    song.countApprox = true; return Math.round(hmpOnsetCum(P, st));
}
function hmpCompact(n) { n = Math.round(n); if (n < 1000) return String(n); let u = 'K', v = n / 1e3; if (v >= 999.5) { u = 'M'; v /= 1e3; } if (u === 'M' && v >= 999.5) { u = 'B'; v /= 1e3; } return parseFloat(v < 10 ? v.toFixed(2) : v < 100 ? v.toFixed(1) : v.toFixed(0)) + u; }
// A scan cached by an older version has no onsetBins: one lazy pass in the MIDI worker (note-ons only), then stored with the scan.
function hmpDensityLoad(song) {
    if (song.onsetBusy || song.onsetFailed || !song.streaming || !song.file) return;
    song.onsetBusy = true;
    (async () => {
        const wasm = await (await embeddedFetch('wasm/core.wasm')).arrayBuffer(), c = new mev_client_js_1.MevClient(makeWorker('large-midi-worker.js'));
        try {
            const r = await c.request('density', { file: song.file, wasm });
            song.onsetBins = r.onsetBins; song.onsetRate = r.onsetRate; song.onsetPrefix = null;
            hmpSmallGet(song.file).then(s => { if (s.midiScan && !s.midiScan.onsetBins) hmpSmallPut(song.file, { midiScan: { ...s.midiScan, onsetBins: r.onsetBins, onsetRate: r.onsetRate } }); }).catch(() => { });
        }
        finally { c.close(); }
    })().catch(e => { song.onsetFailed = true; console.warn('Note density unavailable', e); });
}
function hmpDensityText(song, t) {
    const n = hmpNps(song, t, player.speed);
    if (n === null) { hmpDensityLoad(song); return song.onsetFailed ? '' : '… NPS'; }
    return hmpCompact(n) + ' NPS';
}
// The subtitle is below the time text until it is moved ("auto"); once the time text is dragged the subtitle keeps its place.
function hmpSubtitlePin() {
    const sub = $('subtitle'), sx = $('subx'), sy = $('suby');
    if (sub.hidden || !sub.textContent || Number.isFinite(parseFloat(sx.value)) && Number.isFinite(parseFloat(sy.value))) return;
    const sr = $('stage').getBoundingClientRect(), r = sub.getBoundingClientRect();
    sx.value = Math.round(Math.max(0, Math.min(100, (r.left - sr.left) / sr.width * 100)) * 10) / 10;
    sy.value = Math.round(Math.max(0, Math.min(100, (r.top - sr.top) / sr.height * 100)) * 10) / 10;
}
function hmpHudUpdate(t, sheetMode, subtitle, notesText) {
    const el = $('lyrics'), sub = $('subtitle'), song = player.song, media = !!(player.audioBuffer || player.video || player.segmentedMedia), parts = [];
    if (song) {
        if (hmpHud.time) parts.push(`${fmt(t)} / ${media ? hmpClockTotal() : fmt(song.duration)}` + (player.video ? '' : player.audioBuffer ? ' · ' + player.audioBuffer.numberOfChannels + ' channels' : ''));
        if (!media && hmpHud.count && notesText) parts.push(notesText);
        if (!media && hmpHud.density) { const s = hmpDensityText(song, t); if (s) parts.push(s); }
    }
    const text = parts.join(' · '), subText = !sheetMode && subtitle ? subtitle : '';
    hmpSetText(el, text); if (el.hidden !== !text) el.hidden = !text;
    hmpSetText(sub, subText); if (sub.hidden !== !subText) sub.hidden = !subText;
    const vertical = $('textdirection').value === 'vertical-rl', x = hmpPct($('textx').value, 2), y = hmpPct($('texty').value, 85);
    const font = { writingMode: $('textdirection').value, fontWeight: $('textbold').checked ? 'bold' : 'normal', fontStyle: $('textitalic').checked ? 'italic' : 'normal', color: $('textcolor').value, fontSize: $('textsize').value + 'px' };
    const room = px => vertical ? '96%' : `min(96%, max(4em, calc(100% - ${px}%)))`;
    hmpStyleC(el, { left: x + '%', top: y + '%', bottom: 'auto', maxWidth: room(x), ...font });
    if (!subText) return;
    const sx = parseFloat($('subx').value), sy = parseFloat($('suby').value);
    let left, top, ex = x;
    if (Number.isFinite(sx) && Number.isFinite(sy)) { ex = hmpPct(sx, x); left = ex + '%'; top = hmpPct(sy, y) + '%'; }
    else if (vertical) { left = `calc(${x}% + ${el.hidden ? 0 : el.offsetWidth}px)`; top = y + '%'; }
    else { left = x + '%'; top = `calc(${y}% + ${el.hidden ? 0 : el.offsetHeight}px)`; }
    hmpStyleC(sub, { left, top, maxWidth: room(ex), ...font });
}
// Dragging (pointer events: mouse, pen, touch).  The box stays inside the stage; the result is written to the x/y fields.
(() => {
    const stage = $('stage'), PAIR = { lyrics: ['textx', 'texty'], subtitle: ['subx', 'suby'] };
    let drag = null;
    stage.addEventListener('pointerdown', e => {
        if (e.button !== 0 || e.isPrimary === false) return;
        const el = e.target.closest && e.target.closest('#lyrics,#subtitle');
        if (!el || el.hidden || !el.textContent) return;
        const r = el.getBoundingClientRect();
        drag = { el, id: e.pointerId, dx: e.clientX - r.left, dy: e.clientY - r.top, x0: e.clientX, y0: e.clientY, go: false };
        try { el.setPointerCapture(e.pointerId); } catch { }
        e.preventDefault();
    });
    stage.addEventListener('pointermove', e => {
        const d = drag; if (!d || e.pointerId !== d.id) return;
        if (!d.go) { if (Math.hypot(e.clientX - d.x0, e.clientY - d.y0) < 3) return; d.go = true; if (d.el.id === 'lyrics') hmpSubtitlePin(); }
        const sr = stage.getBoundingClientRect(), er = d.el.getBoundingClientRect(), maxL = Math.max(0, sr.width - er.width), maxT = Math.max(0, sr.height - er.height);
        const left = Math.max(0, Math.min(maxL, e.clientX - d.dx - sr.left)), top = Math.max(0, Math.min(maxT, e.clientY - d.dy - sr.top));
        const pct = (v, max, size) => Math.max(0, Math.min(Math.floor(max / size * 1000) / 10, Math.round(v / size * 1000) / 10));
        const [fx, fy] = PAIR[d.el.id];
        $(fx).value = pct(left, maxL, sr.width); $(fy).value = pct(top, maxT, sr.height);
        // keep the text under the pointer without waiting for the next frame
        hmpStyleC(d.el, { left: $(fx).value + '%', top: $(fy).value + '%' });
    });
    const end = e => {
        const d = drag; if (!d || e.pointerId !== d.id) return;
        drag = null; try { d.el.releasePointerCapture(d.id); } catch { }
        if (d.go) hmpPosSave();
    };
    for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) stage.addEventListener(t, end);
})();
// ---- Album picture (unit BB): drag it anywhere on the stage, hide it with the x (this file only), switch it off in Settings.
// hmpCover.art: the open file is audio with embedded art.  hide: closed with the x (cleared by the next file or by re-checking
// the Settings box).  off: the "Album art" box is unchecked.  pos: {x, y} = left/top edge in percent of the stage, or null
// (= the default top-right corner from the CSS).
const hmpCover = { art: false, hide: false, off: false, pos: null, v: {} };
try {
    hmpCover.off = localStorage.getItem('hmp.coverShow') === 'false';
    const o = JSON.parse(localStorage.getItem('hmp.coverPos') || 'null');
    if (o && Number.isFinite(parseFloat(o.x)) && Number.isFinite(parseFloat(o.y))) hmpCover.pos = { x: hmpPct(o.x, 0), y: hmpPct(o.y, 0) };
} catch { }
function hmpCoverSig() { const cv = $('corner-cover'); return cv.hidden ? 0 : cv.offsetLeft + ',' + cv.offsetTop + ',' + cv.offsetWidth + ',' + cv.offsetHeight; }
// Spectrogram header row (canvas y 0..24): where the chord/key/BPM text may go.  The picture only counts while it is shown and
// overlaps that row.  The text stops left of it (the usual case: picture in a right-hand corner) or, when there is more room on
// its right, starts right of it.
function hmpCoverBand(c, w, left) {
    const cv = $('corner-cover'), o = { on: false, x0: left + 6, lim: w - 60 };
    if (cv.hidden) return o;
    const cr = cv.getBoundingClientRect(), br = c.getBoundingClientRect(), a = cr.left - br.left, b = cr.right - br.left;
    if (cr.top - br.top >= 24 || cr.bottom - br.top <= 0 || b <= left || a >= w) return o;
    o.on = true;
    if (o.lim - (b + 10) > a - 10 - o.x0) o.x0 = b + 10; else o.lim = Math.min(o.lim, a - 10);
    return o;
}
// Place the picture (clamped inside the stage), put the x in its top-right corner, and tell the title / message line how far
// they may reach (--cvr-info / --cvr-err, only for the rows the picture overlaps).
function hmpCoverLayout() {
    const st = $('stage'), cv = $('corner-cover'), xb = $('corner-cover-x'), v = hmpCover.v;
    const setVar = (n, val) => { if (v[n] !== val) { v[n] = val; if (val) st.style.setProperty(n, val); else st.style.removeProperty(n); } };
    if (cv.hidden) { setVar('--cvr-info', ''); setVar('--cvr-err', ''); return; }
    const p = hmpCover.pos, sw = st.clientWidth, sh = st.clientHeight;
    if (p) hmpStyleC(cv, { right: 'auto', left: Math.max(0, Math.min(p.x / 100 * sw, sw - cv.offsetWidth)) + 'px', top: Math.max(0, Math.min(p.y / 100 * sh, sh - cv.offsetHeight)) + 'px' });
    hmpStyleC(xb, { left: (cv.offsetLeft + cv.offsetWidth - xb.offsetWidth - 4) + 'px', top: (cv.offsetTop + 4) + 'px' });
    const cr = cv.getBoundingClientRect();
    for (const [id, n] of [['info', '--cvr-info'], ['error', '--cvr-err']]) {
        const r = $(id).getBoundingClientRect();
        setVar(n, cr.top < r.bottom && cr.bottom > r.top && cr.left > r.left + 40 ? Math.round(cr.left - r.left - 8) + 'px' : '');
    }
}
function hmpCoverShow() {
    const cv = $('corner-cover'), xb = $('corner-cover-x'), box = $('hud-cover'), on = hmpCover.art && !hmpCover.hide && !hmpCover.off;
    if (cv.hidden === on) cv.hidden = !on;
    if (xb.hidden === on) xb.hidden = !on;
    if (!on) xb.classList.remove('show');
    box.checked = on; box.disabled = !hmpCover.art; const row = $('cover-graphic-row'); if (row) row.style.display = hmpCover.art ? '' : 'none';
    hmpCoverLayout();
}
function hmpCoverArt(has) { hmpCover.art = has; hmpCover.hide = false; hmpCoverShow(); }
(() => {
    const st = $('stage'), cv = $('corner-cover'), xb = $('corner-cover-x');
    let d = null, tap = 0;
    const closeMenus = () => { for (const m of document.querySelectorAll('.menu')) m.open = false; };
    const hideX = () => { clearTimeout(tap); xb.classList.remove('show'); };
    // Pointer events on the picture stop here: they must not pan the spectrogram or click anything on the stage.
    cv.addEventListener('pointerdown', e => {
        e.stopPropagation(); closeMenus();
        if (e.button !== 0 || e.isPrimary === false) return;
        const r = cv.getBoundingClientRect();
        d = { id: e.pointerId, dx: e.clientX - r.left, dy: e.clientY - r.top, x0: e.clientX, y0: e.clientY, go: false, touch: e.pointerType === 'touch' };
        try { cv.setPointerCapture(e.pointerId); } catch { }
        e.preventDefault();
    });
    cv.addEventListener('pointermove', e => {
        if (!d || e.pointerId !== d.id) return;
        e.stopPropagation();
        if (!d.go) { if (Math.hypot(e.clientX - d.x0, e.clientY - d.y0) < 3) return; d.go = true; cv.classList.add('dragging'); hideX(); }
        const sr = st.getBoundingClientRect(), sw = st.clientWidth, sh = st.clientHeight, mx = Math.max(0, sw - cv.offsetWidth), my = Math.max(0, sh - cv.offsetHeight);
        const left = Math.max(0, Math.min(mx, e.clientX - d.dx - sr.left - st.clientLeft)), top = Math.max(0, Math.min(my, e.clientY - d.dy - sr.top - st.clientTop));
        const pct = (val, max, size) => Math.max(0, Math.min(Math.floor(max / size * 1000) / 10, Math.round(val / size * 1000) / 10));
        hmpCover.pos = { x: pct(left, mx, sw), y: pct(top, my, sh) };
        hmpCoverLayout(); // now, so that this frame's spectrogram header already sees the new place
    });
    const end = e => {
        if (!d || e.pointerId !== d.id) return;
        e.stopPropagation();
        const g = d; d = null; try { cv.releasePointerCapture(g.id); } catch { }
        cv.classList.remove('dragging');
        if (g.go) { try { localStorage.setItem('hmp.coverPos', JSON.stringify(hmpCover.pos)); } catch { } }
        else if (g.touch && e.type === 'pointerup') { xb.classList.add('show'); clearTimeout(tap); tap = setTimeout(hideX, 4000); } // a tap shows the x for a moment
    };
    for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) cv.addEventListener(t, end);
    cv.addEventListener('click', e => e.stopPropagation());
    cv.addEventListener('load', hmpCoverLayout);
    // The x: its own element (never part of a drag).  Hides the picture for this file only.
    for (const t of ['pointermove', 'pointerup', 'pointercancel']) xb.addEventListener(t, e => e.stopPropagation());
    xb.addEventListener('pointerdown', e => { e.stopPropagation(); closeMenus(); });
    xb.addEventListener('click', e => { e.stopPropagation(); hideX(); hmpCover.off = true; try { localStorage.setItem('hmp.coverShow', 'false'); } catch { } hmpCoverShow(); });
    cv.addEventListener('error', () => { if (hmpCover.art) hmpCoverArt(false); });
    document.addEventListener('pointerdown', e => { if (!e.target.closest || !e.target.closest('#corner-cover,#corner-cover-x')) hideX(); }, true);
    $('hud-cover').addEventListener('change', () => {
        hmpCover.off = !$('hud-cover').checked; if (!hmpCover.off) hmpCover.hide = false;
        try { localStorage.setItem('hmp.coverShow', String(!hmpCover.off)); } catch { }
        hmpCoverShow();
    });
    addEventListener('resize', hmpCoverLayout);
    let last = 0; // the title row, the window size or the layout can change without an event: look again about 10 times a second
    requestAnimationFrame(function loop(ts) { if (!cv.hidden && ts - last > 100) { last = ts; hmpCoverLayout(); } requestAnimationFrame(loop); });
    hmpCoverShow();
})();
const playbackCurves = new WeakMap();
const playbackCurveControls = {
    speed: 'Speed (%)', pitch: 'Pitch (semitones)', volume: 'Volume',
    'media-balance': 'Balance (%)', 'media-chorus': 'Chorus (%)', 'media-reverb': 'Reverb (%)',
    'media-noise': 'Noise reduction (%)', 'media-compressor': 'Compressor (on/off)', // MIDI only
    'video-brightness': 'Brightness (%)', 'video-contrast': 'Contrast (%)',
    'video-saturation': 'Saturation (%)', 'video-gamma': 'Gamma', 'video-hue': 'Hue (°)',
    'video-rotation': 'Rotation (°)', 'video-scale-x': 'Horizontal size (%)', 'video-scale-y': 'Vertical size (%)',
};
function playbackCurveFile() {
    return playlist.items.find(item => item.id === loadedEntry)?.file;
}
const playbackCurveBases = new Map();
function clearPlaybackCurve(id) {
    const file = playbackCurveFile();
    const curves = playbackCurves.get(file);
    let cleared = false;
    if (curves?.[id]?.length) {
        delete curves[id];
        cleared = true;
        // A MIDI speed/pitch curve is part of the prepared audio: prepare it again without the curve.
        if ((id === 'speed' || id === 'pitch') && hmpMediaKind() === 'midi' && !player.playing && !player.starting) player.invalidatePCM();
    }
    if (playbackCurveBases.get(file)?.[id] !== undefined) {
        delete playbackCurveBases.get(file)[id];
        cleared = true;
    }
    return cleared;
}
async function restartCurvePlayback() {
    const playing = player.playing || player.starting;
    player.pause();
    invalidateAudioPrefetch();
    if (hmpMediaKind() === 'midi') player.invalidatePCM();
    if (playing && player.signedSpeed !== 0) await player.play();
}
function audioPlaybackClock(file, duration, speed, pitch) {
    const { speed: speedCurve, pitch: pitchCurve } = playbackCurves.get(file) || {};
    if (!(duration > 0 && speed > 0) || !(speedCurve?.length || pitchCurve?.length)) return null;
    return HMPPlaybackGraph.audioClock(duration, { speed: speedCurve, pitch: pitchCurve }, speed, pitch);
}
player.audioPlaybackClock = (buffer, speed, pitch, file) =>
    audioPlaybackClock(file || hmpAudioFiles.get(buffer), buffer.duration, speed, pitch);
function stylePlaybackGraph(dialog) {
    dialog.classList.add('hmp-compact-graph');
    if ($('hmp-compact-graph-style')) return;
    const style = document.createElement('style');
    style.id = 'hmp-compact-graph-style';
    style.textContent = `
        .hmp-compact-graph { width: 360px; max-width: calc(100vw - 16px); }
        .hmp-compact-graph .dialogbody { max-height: 75dvh; }
        .hmp-compact-graph svg { display: block; width: 100%; background: #fafafa; touch-action: none; }
        .hmp-compact-graph .ed-gridline { fill: none; stroke: #ccd4dd; }
        .hmp-compact-graph polyline { fill: none; stroke: #185cad; stroke-width: 2; }
        .hmp-compact-graph circle { fill: #185cad; cursor: grab; }
        .hmp-compact-graph .ed-chosen { fill: #b64d00; }
        .hmp-compact-graph :is(.ed-actions,.ed-fields) { display:flex; flex-wrap:wrap; gap:5px; margin-top:6px; }
    `;
    document.head.append(style);
}
function playbackDuration() {
    return player.video?.duration || player.segmentedMedia?.duration || player.song?.duration || 0;
}
function playbackScalar(id) {
    const field = $(id);
    if (field?.type === 'checkbox') return field.checked ? 1 : 0;
    if (field?.value?.trim() !== '') return Number(field.value) || 0;
    if (id === 'speed') return player.signedSpeed * 100;
    if (id === 'pitch') return Number(player.pitch) || 0;
    return Number($(id)?.value) || 0;
}
function openPlaybackCurve(id) {
    const file = playbackCurveFile(), duration = playbackDuration();
    if (!file || !(duration > 0) || !globalThis.HMPPlaybackGraph || (player.signedSpeed<0&&(id==='speed'||id==='pitch'))) return;
    const openGraph = document.querySelector('dialog.hmp-compact-graph[open]');
    if (openGraph) { openGraph.querySelector('button')?.focus(); return; }
    const input = $(id), label = playbackCurveControls[id];
    // MIDI speed/pitch curves are rendered into the prepared audio (the same events Save As writes):
    // playback pauses while the graph is open and is prepared again, then resumed, when it closes.
    const midiPrepared = hmpMediaKind() === 'midi' && (id === 'speed' || id === 'pitch');
    const midiWasPlaying = midiPrepared && (player.playing || player.starting);
    let midiChanged = false;
    if (midiPrepared) player.pause();
    const isOnOff = input.type === 'checkbox';
    const bases = playbackCurveBases.get(file) || Object.create(null);
    if (bases[id] === undefined) bases[id] = playbackScalar(id);
    playbackCurveBases.set(file, bases);
    const curves = playbackCurves.get(file) || Object.create(null);
    const dialog = document.createElement('dialog');
    stylePlaybackGraph(dialog);
    dialog.innerHTML = '<div class="caption"><span id="hmp-curve-title"></span><button type="button" aria-label="Close">×</button></div><div class="dialogbody"><div></div></div>';
    dialog.setAttribute('aria-labelledby', 'hmp-curve-title');
    dialog.querySelector('span').textContent = label;
    dialog.querySelector('button').onclick = () => dialog.close();
    dialog.addEventListener('close', () => {
        dialog.remove();
        if (!midiPrepared || playbackCurveFile() !== file) return;
        if (midiChanged) { cancelBackground(); player.invalidatePCM(); hmpMidiSpectrumStop(); }
        if (midiWasPlaying && player.signedSpeed > 0) run(() => player.play());
    }, { once: true });
    document.body.append(dialog);
    HMPPlaybackGraph.create(dialog.querySelector('.dialogbody > div'), {
        busy: () => playbackCurveFile() !== file,
        change(points, dragging) {
            if (playbackCurveFile() !== file) return;
            if (points.length) curves[id] = points;
            else {
                const base = playbackCurveBases.get(file)?.[id];
                delete curves[id];
                if (base !== undefined) restorePlaybackNumber(id, base);
            }
            playbackCurves.set(file, curves);
            if (midiPrepared) midiChanged = true;
            if (!dragging && (hmpMediaKind() === 'audio' || !!player.segmentedMedia?.video) && (id === 'speed' || id === 'pitch'))
                run(restartCurvePlayback);
        },
    }).show({
        xlabel: 'Source time (s)', ylabel: label, min: id === 'speed' ? 10 : isOnOff ? 0 : Number(input.min),
        max: isOnOff ? 1 : Number(input.max), shape: isOnOff ? 's' : '', base: id === 'speed' ? Math.max(10, bases[id]) : bases[id],
        position: Math.min(1, Math.max(0, player.time / duration)),
        toDisplay: x => x * duration, fromDisplay: seconds => seconds / duration,
    }, curves[id], true);
    dialog.showModal();
}
const playbackCurveButtons = new Map();
const playbackNumbers = new Map();
const playbackEdits = new Set();
const playbackDirty = new Set();
function showPlaybackNumber(id, value) {
    const field = playbackNumbers.get(id) || $(id);
    if (field.type === 'checkbox') return;
    if (document.activeElement !== field && !playbackEdits.has(id)) field.value = String(value);
}
function restorePlaybackNumber(id, value) {
    const control = $(id), field = playbackNumbers.get(id) || control;
    if (control.type === 'checkbox') { control.checked = Number(value) >= .5; control.dispatchEvent(new Event('input', { bubbles: true })); return; }
    control.value = String(value);
    field.value = String(value);
    // Volume, balance, chorus and reverb are number boxes that listen to 'input'; speed and pitch listen to 'change'.
    if (control.type !== 'number' || (id !== 'speed' && id !== 'pitch')) control.dispatchEvent(new Event('input', { bubbles: true }));
    if (control.type === 'number') control.dispatchEvent(new Event('change', { bubbles: true }));
}
function installPlaybackNumber(id, control, label) {
    let field = control;
    if (control.type === 'range') {
        field = document.createElement('input');
        field.type = 'number';
        field.min = control.min; field.max = control.max; field.step = 'any';
        field.value = control.value;
        field.style.width = '5.5em';
        field.setAttribute('aria-label', label);
        control.after(field);
    }
    playbackNumbers.set(id, field);
    field.addEventListener('input', () => {
        if (field.validity.badInput || field.value.trim() === '' || !Number.isFinite(field.valueAsNumber)) return;
        playbackEdits.add(id);
        if (!(id==='speed'&&(field.valueAsNumber<0||player.signedSpeed<0)) && clearPlaybackCurve(id) && id === 'speed') playbackDirty.add(id);
        appliedPlaybackCurves.delete(id);
    });
    if (field !== control) {
        const commit = () => {
            if (field.validity.badInput || field.value.trim() === '' || !Number.isFinite(field.valueAsNumber)) {
                field.value = control.value; playbackEdits.delete(id); return;
            }
            control.value = String(Math.max(Number(control.min), Math.min(Number(control.max), field.valueAsNumber)));
            field.value = control.value;
            playbackEdits.delete(id);
            control.dispatchEvent(new Event('input', { bubbles: true }));
        };
        field.addEventListener('change', commit);
        field.addEventListener('blur', () => { if (playbackEdits.has(id)) commit(); });
        control.addEventListener('input', () => { playbackEdits.delete(id); field.value = control.value; });
    } else {
        const finish = () => {
            playbackEdits.delete(id);
            if (field.validity.badInput || field.value.trim() === '') {
                const curves = playbackCurves.get(playbackCurveFile());
                field.value = curves?.[id]?.length ? '' : String(playbackScalar(id));
            }
        };
        field.addEventListener('change', finish);
        field.addEventListener('blur', finish);
    }
}
document.addEventListener('DOMContentLoaded', () => {
    for (const [id, label] of Object.entries(playbackCurveControls)) {
        const input = $(id), row = input?.closest('label');
        if (!row) continue;
        if (input.type !== 'checkbox') installPlaybackNumber(id, input, label);
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = '…';
        button.className = 'hmp-curve-btn';
        if (!$('hmp-curve-btn-style')) document.head.insertAdjacentHTML('beforeend', '<style id="hmp-curve-btn-style">.hmp-curve-btn{min-height:32px;min-width:32px}.hmp-curve-lock{opacity:.5}</style>');
        button.setAttribute('aria-label', label + ' time graph');
        button.title = 'Change ' + label.replace(/ \(.*\)$/, '').toLowerCase() + ' over time (opens a graph)';
        button.onclick = () => openPlaybackCurve(id);
        row.append(button);
        playbackCurveButtons.set(id, button);
    }
    const saveAs = document.createElement('button');
    saveAs.type = 'button';
    saveAs.textContent = 'Save as';
    saveAs.onclick = () => $('file-save-as').click();
    $('playsettings').querySelector('.dialogbottom').prepend(saveAs);
    $('graphic').addEventListener('input', event => {
        const id = event.target.id;
        if (id.startsWith('video-')) clearPlaybackCurve(id);
    }, true);
    $('video-transform-reset').addEventListener('click', () => {
        for (const id of ['video-rotation', 'video-scale-x', 'video-scale-y']) clearPlaybackCurve(id);
    }, true);
    $('video-color-reset').addEventListener('click', () => {
        for (const key of Object.keys(colorDefaults)) clearPlaybackCurve('video-' + key);
    }, true);
    updatePlaybackCurves();
});
// Rotation and size are applied to the PICTURE (pixels of each frame drawn into an output-size canvas), never with a
// CSS transform: the preview, the screenshot and the saved file all use the same transform (HMPVideoFx.draw).
const vfx = {canvas: null, ctx: null, rot: null, sx: null, sy: null, w: 0, h: 0, dur: 0, size: [0, 0]};
let vfxWarned = false;
function vfxFrame() {
    const kind = hmpMediaKind(), file = kind === 'video' && playbackCurveFile();
    const video = $('video'), seg = player.segmentedMedia?.video?.canvas, useSeg = !!seg && !seg.hidden;
    const src = useSeg ? seg : video;
    const w = useSeg ? seg.width : video.videoWidth, h = useSeg ? seg.height : video.videoHeight;
    const curves = (file && playbackCurves.get(file)) || {}, dur = playbackDuration();
    const frac = dur > 0 ? Math.min(1, Math.max(0, player.time / dur)) : 0;
    const spec = [['video-rotation', 0], ['video-scale-x', 100], ['video-scale-y', 100]];
    const v = spec.map(([id, def]) => {
        const pts = curves[id];
        return pts?.length && dur > 0 ? HMPPlaybackGraph.value(pts, frac, playbackCurveBases.get(file)?.[id] ?? def) : Number($(id)?.value ?? def);
    });
    const animated = spec.some(([id]) => curves[id]?.length);
    const need = !!file && w > 0 && h > 0 && (animated || v[0] % 360 !== 0 || v[1] !== 100 || v[2] !== 100) && (useSeg || video.readyState >= 2);
    if (!need) {
        if (vfx.canvas && !vfx.canvas.hidden) vfx.canvas.hidden = true;
        return;
    }
    if (!vfx.canvas) {
        const c = vfx.canvas = document.createElement('canvas');
        c.id = 'video-fx';
        c.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;object-fit:contain;background:#000;pointer-events:none;z-index:1';
        video.after(c);
        vfx.ctx = c.getContext('2d');
    }
    const c = vfx.canvas, cur = id => curves[id];
    if (vfx.rot !== cur('video-rotation') || vfx.sx !== cur('video-scale-x') || vfx.sy !== cur('video-scale-y') || vfx.w !== w || vfx.h !== h || vfx.dur !== dur ||
        vfx.b0 !== $('video-rotation')?.value || vfx.b1 !== $('video-scale-x')?.value || vfx.b2 !== $('video-scale-y')?.value) {
        Object.assign(vfx, {rot: cur('video-rotation'), sx: cur('video-scale-x'), sy: cur('video-scale-y'), w, h, dur,
            b0: $('video-rotation')?.value, b1: $('video-scale-x')?.value, b2: $('video-scale-y')?.value});
        const part = (id, def, i) => ({points: curves[id] || [], base: curves[id]?.length ? (playbackCurveBases.get(file)?.[id] ?? def) : v[i]});
        vfx.size = HMPVideoFx.frameSize(w, h, part('video-rotation', 0, 0), part('video-scale-x', 100, 1), part('video-scale-y', 100, 2), dur);
        const capped = vfx.size[2] < 1; // frameSize shrinks the whole picture when the output would exceed 64 megapixels
        if (capped !== !!vfx.capped) { vfx.capped = capped; if (capped) globalThis.hmpPrint.note('The picture is shown smaller: the output is limited to 64 megapixels.'); }
    }
    if (c.hidden) c.hidden = false;
    if (c.width !== vfx.size[0]) c.width = vfx.size[0];
    if (c.height !== vfx.size[1]) c.height = vfx.size[1];
    // Colour goes on the picture inside draw(), so the black padding stays black, as in the export. Browsers without
    // canvas filters get the CSS filter on the canvas instead (padding then greys, as before).
    const onPicture = HMPVideoFx.draw(vfx.ctx, src, w, h, c.width, c.height, v[0], v[1], v[2], video.style.filter, vfx.size[2]);
    const cssFilter = onPicture ? '' : video.style.filter;
    if (c.style.filter !== cssFilter) c.style.filter = cssFilter;
}
const appliedPlaybackCurves = new Map();
function updatePlaybackCurves() {
    const kind = hmpMediaKind(), av = kind === 'audio' || kind === 'video', midi = kind === 'midi';
    const nativeVideo = kind === 'video' && !!player.video && !player.segmentedMedia && player.signedSpeed >= 0;
    const file = (av || midi) && playbackCurveFile();
    const duration = playbackDuration();
    const curves = file && playbackCurves.get(file);
    const fraction = duration > 0 ? Math.min(1, Math.max(0, player.time / duration)) : 0;
    const forwardAudio = kind === 'audio' && !recAudioMode.controls && player.signedSpeed >= 0;
    const segmentedVideo = kind === 'video' && !!player.segmentedMedia?.video && player.signedSpeed >= 0;
    // MIDI: speed/pitch curves are prepared into the audio (forward, built-in synthesizer); the effect curves drive the
    // live effects chain, which needs the built-in synthesizer too.
    const midiEnabled = id => id === 'speed' || id === 'pitch' ? !!player.song?.streaming && !player.output && !hmpReverse() : id === 'volume' ? true : hmpMidiInternalMapper();
    const enabled = id => midi ? midiEnabled(id) : id === 'speed' ? forwardAudio || nativeVideo || segmentedVideo :
        id === 'pitch' ? forwardAudio || nativeVideo && (!player.playing || !!player.videoPitch) || segmentedVideo : av;
    const values = {};
    for (const [id, button] of playbackCurveButtons) {
        const visible = id.startsWith('video-') ? kind === 'video' : id === 'media-noise' || id === 'media-compressor' ? midi : av || midi;
        button.hidden = !visible;
        button.disabled = !file || !(duration > 0) || !enabled(id);
        button.title = visible && !enabled(id) ? (midi ? 'Available with forward playback and the built-in synthesizer' : 'Available in forward audio or native video playback') : playbackCurveControls[id] + ' time graph';
        // Active state: a bold blue "..." while a curve is set for this row.
        const on = visible && !!curves?.[id]?.length ? '1' : '';
        if ((button.dataset.curveOn || '') !== on) {
            button.dataset.curveOn = on;
            button.classList.toggle('hmp-curve-on', !!on);
            button.style.cssText = on ? 'font-weight:bold;color:#185cad;box-shadow:inset 0 0 0 2px #185cad' : '';
        }
        // While a graph is set the plain control is locked (only the graph dialog's Clear removes the graph).
        const lock = !!on && enabled(id), lockTitle = 'A graph is set; click ... to edit or clear it';
        // inert (not disabled): other code owns the disabled state of these controls.
        for (const el of new Set([$(id), playbackNumbers.get(id)])) {
            if (!el || el.inert === lock) continue;
            el.inert = lock;
            el.classList.toggle('hmp-curve-lock', lock);
        }
        const lockRow = $(id).closest('label');
        if (lockRow && (lockRow.title === lockTitle) !== lock) { if (lock) lockRow.title = lockTitle; else lockRow.removeAttribute('title'); }
        const previous = appliedPlaybackCurves.get(id);
        if (previous && previous.file !== file) {
            showPlaybackNumber(id, id==='speed'?player.signedSpeed*100:previous.base);
            if ($(id).type === 'range') $(id).value = String(previous.base);
            if (id === 'volume') applyPlaybackVolume(previous.base);
            if (id === 'media-balance') player.setMediaBalance(previous.base);
            if (id === 'media-noise') { player.setMediaNoise(previous.base); $('media-noise-value').textContent = previous.base + '%'; }
            if (id === 'media-compressor') { $('media-compressor').checked = previous.base >= .5; compressorUpdate(); }
            if (id === 'media-chorus' || id === 'media-reverb')
                player.setMediaEffects(+$('media-chorus').value, +$('media-reverb').value);
            // Rate belongs to the current file; never restore an old file's graph rate here.
            if (id === 'pitch' && player.videoPitch) player.videoPitch.parameters.get('semitones').value = previous.base;
            appliedPlaybackCurves.delete(id);
        }
        const points = enabled(id) && curves?.[id];
        if (points?.length) {
            const base = playbackCurveBases.get(file)?.[id] ?? playbackScalar(id);
            values[id] = HMPPlaybackGraph.value(points, fraction, base);
            // A blank field is the explicit indication that this control is
            // automated. The graph remains the source of the live value.
            const field = playbackNumbers.get(id) || $(id);
            if (field.type === 'number' && document.activeElement !== field && !playbackEdits.has(id)) field.value = '';
            appliedPlaybackCurves.set(id, { file, base });
        } else {
            const previous = appliedPlaybackCurves.get(id);
            if (previous) {
                showPlaybackNumber(id, id==='speed'?player.signedSpeed*100:previous.base);
                if ($(id).type === 'range') $(id).value = String(previous.base);
                appliedPlaybackCurves.delete(id);
            }
            if ($(id).type === 'range') showPlaybackNumber(id, $(id).value);
        }
        if ((kind === 'audio' || midi) && (id === 'speed' || id === 'pitch')) {
            delete values[id];
            continue;
        }
    }
    if (values.volume !== undefined) applyPlaybackVolume(values.volume);
    if (values['media-balance'] !== undefined && values['media-balance'] !== player.mediaBalance)
        player.setMediaBalance(values['media-balance']);
    if (values['media-noise'] !== undefined && values['media-noise'] !== player.mediaNoise) {
        player.setMediaNoise(values['media-noise']);
        $('media-noise-value').textContent = Math.round(values['media-noise']) + '%';
    }
    if (values['media-compressor'] !== undefined) {
        const on = values['media-compressor'] >= .5;
        if (on !== !!player.mediaCompressor) { $('media-compressor').checked = on; compressorUpdate(); }
    }
    const chorus = values['media-chorus'] ?? player.mediaChorus;
    const reverb = values['media-reverb'] ?? player.mediaReverb;
    if ((values['media-chorus'] !== undefined || values['media-reverb'] !== undefined) &&
        (chorus !== player.mediaChorus || reverb !== player.mediaReverb))
        player.setMediaEffects(chorus, reverb);
    if (nativeVideo && values.speed > 0) HMPNativeVideoSpeed.setRate(player.video,values.speed / 100);
    if (nativeVideo && values.pitch !== undefined && player.videoPitch) {
        const pitch = player.videoPitch.parameters.get('semitones');
        if (pitch.value !== values.pitch) pitch.value = values.pitch;
    }
    if (Object.keys(values).some(id => id.startsWith('video-'))) {
        const setting = id => values[id] ?? Number($(id).value);
        const color = Object.fromEntries(Object.keys(colorDefaults).map(key => [key, setting('video-' + key)]));
        const video = $('video');
        video.style.filter = HMPVideoColor.filter(color, $('video-gamma-filter'));
    }
}
// Also drive native video graphs from the media clock, not just the UI RAF
// (which is suspended in background tabs). The callback is source-time based.
player.nativeVideoRate=t=>{
 const file=playbackCurveFile(),points=playbackCurves.get(file)?.speed;
 const duration=player.video?.duration;
 return player.signedSpeed>0&&duration>0&&points?.length?Math.max(.1,Math.min(5,HMPPlaybackGraph.value(points,Math.max(0,Math.min(1,t/duration)),player.speed*100)/100)):player.speed;
};
const syncNativeVideoRate=()=>{if(player.video&&!player.segmentedMedia&&player.signedSpeed>0){const r=player.nativeVideoRate(player.video.currentTime);HMPNativeVideoSpeed.setRate(player.video,r);}};
$('video').addEventListener('timeupdate',syncNativeVideoRate);
$('video').addEventListener('seeked',syncNativeVideoRate);
function frame(ts) {
    updatePlaybackCurves();
    try { vfxFrame(); } catch (error) {
        // A throw here would stop the whole render loop (no re-arm below): fall back to the plain video and keep going.
        if (vfx.canvas) vfx.canvas.hidden = true;
        if (!vfxWarned) { vfxWarned = true; console.warn('[HMP] video picture transform failed; showing the plain video', error); }
    }
    if (recAudioMode.controls) {
        requestAnimationFrame(frame);
        const rate = recAudioMode.rate || +$('rate').value || 44100;
        const spec = recAudioMode.spec, time = recAudioMode.samples / rate;
        const job = recAudioMode.ana;
        if (spec?.draw(time, rate, String(job?.rev || 0)) && job)
            hmpAudioAnalysisFrame(spec.Tv, job, $('rec-audio-spectrum'), spec);
        return;
    }
    const t = player.time || 0, T = hmpViewTime(t, typeof ts === 'number' ? ts : performance.now()); view.channelPitch = synth.options.map(o => o.pitch); syncSettingsMode(); const sheetMode = !hmpVideoPromoting && !hmpVisualSession && !player.audioBuffer && !player.video && $('graphic-mode').value === 'sheet' && (!player.song || player.song.streaming); const midiSpec = hmpMidiSpectrumMode(); if (!midiSpec && hmpMidiSpec.session) hmpMidiSpectrumStop(); $('sheet').hidden = !sheetMode; $('scene').hidden = !!hmpVideoPromoting || !!hmpVisualSession || sheetMode || midiSpec || !!player.audioBuffer || !!player.video || !!player.segmentedMedia; $('spectrum').hidden = !player.audioBuffer && !midiSpec && !hmpTapOn(); $('video').hidden = !player.video && !hmpVideoPromoting && !player.segmentedMedia?.video?.keepsNativePicture; try {
    if (hmpVisualSession || player.video || hmpVideoPromoting) { }
    else if (player.audioBuffer) { const src=hmpAudioWaveSource(player.audioBuffer);spectrum.setWaveSource(src); if (!hmpSeekSpectrumPump(src,t)&&hmpMCActive()) hmpMCPump(t); if (spectrum.draw(spectrum.sampleDetail()?t:T, player.audioBuffer.sampleRate, hmpAnalysisSig(null))) hmpAudioAnalysisFrame(spectrum.Tv); }
    else if (midiSpec) hmpMidiSpectrumFrame(t);
    else if (player.segmentedMedia) { if (hmpTapOn()) hmpTapDraw(t, T); }
    else {
        const song = player.song;
        if (!sheetMode && song?.streaming && visualClient) {
            const mev = (player.realtimeMode || player.output) && !song.reverse;
            if(hmpSeekActive())hmpFallSeekPump(song,t,player.speed);
            else{
              const rev = visualTimeline.revision, revision = visualTimeline.observe(t, `${view.mirror}:${!!song.reverse}`);
              if (rev !== revision) song.visualRuns = [];
              if (!visualPending) {
                const request = !song.reverse ? visualTimeline.aheadRequest(t,player.speed,song.duration) : visualTimeline.needs(t,player.playing) ? visualTimeline.request(t,player.playing) : null;
                if (request) requestVisual(song,t,request,revision)?.catch(e=>{if(song===player.song)error(e);});
              }
            }
            song.visualTimeline=visualTimeline;
            song.playedCount = visualTimeline.countAt(t) ?? song.playedCount ?? 0;
            // Only an actual MEV visual-buffer underrun may interrupt playback. The
            // reusable PCM job survives pause; play() waits for the full lead again.
            if(mev && player.playing && !visualTimeline.visibleReady(t,song.duration) && t<song.duration-.02){
                player.pause();status('Buffering 3D Fall blocks…');player.play().catch(error);
            }
        }
        if (sheetMode && song) {
            const st = song.reverse ? song.duration - t : t;
            sheet.update(song, st);
            { const n = hmpSheetCount(song, st); song.playedCount = song.reverse ? Math.max(0, song.noteCount - n) : n; }
        }
        else if (!sheetMode)
            view.draw(song, t, player.pcmJob?.automated&&player.pcmJob.curves.pitch.length?HMPMidiAutomation.value(player.pcmJob.curves.pitch,Math.min(1,t/Math.max(.001,song?.duration||1))):player.pitch);
    }
}
catch (e) {
    if (!view.failed) {
        view.failed = true;
        error(e);
    }
} hmpSetText($('play'), player.playing || player.starting || player.liveStream ? 'Pause' : 'Play'); $('seek').value = hmpDisplayTime(t); hmpSetText($('clock'), hmpVisualSession ? '' : `${fmt(hmpDisplayTime(t))} / ${hmpClockTotal()}`); hmpSetText($('sfname'), font || 'Default GM'); hmpSetText($('file-status'), $('error').textContent || name || 'Ready'); hmpSetText($('info'), (hmpSeekActive()&&((midiSpec||player.audioBuffer||hmpTapOn())?hmpSeekSpec?.loading:!sheetMode&&hmpSeekFall?.loading)?'Loading seek graphics… · ':'')+(hmpVisualSession ? name : player.video ? `${name} · ${player.video.videoWidth} × ${player.video.videoHeight}` : player.segmentedMedia ? hmpSegInfo() : player.audioBuffer ? `${name} · ${hmpChannelCount(player.audioBuffer)} audio channels` : name && player.song ? `${name} · ${(player.song.noteCount ?? player.song.notes.length).toLocaleString()} notes · ${player.song.tracks} ${player.song.tracks === 1 ? 'track' : 'tracks'} · ${font || 'Default sine wave'}` : 'Select a media file.')); if (lyricSong !== player.song) {
    lyricSong = player.song;
    noteTimes = (lyricSong?.events || []).filter(e => (e.s >> 4) === 9 && e.b > 0).map(e => e.time).sort((a, b) => a - b);
    embedded = lyricSong?.lyrics || (lyricSong?.events || []).filter(e => (e.meta === 5 || e.meta === 1) && e.text);
} const lines = externalLyrics !== null ? externalLyrics : (lyrics.length ? lyrics : embedded); const lyricTime = player.song?.reverse ? Math.max(0,player.song.duration-t) : t; const subtitle = (0, subtitles_js_1.subtitleAt)(lines, lyricTime - hmpSubtitleOffset); const sheetLyrics = $('sheet-lyrics'), sheetText = sheetMode ? (subtitle || '').trim() : ''; if (sheetLyrics.textContent !== sheetText)
    sheetLyrics.textContent = sheetText; sheetLyrics.hidden = !sheetText; if ($('lyrics').classList.contains('sheet-info') !== !!sheetMode) $('lyrics').classList.toggle('sheet-info', sheetMode); hmpHudUpdate(hmpDisplayTime(t), sheetMode, subtitle, player.song && !player.video && !player.audioBuffer && !player.segmentedMedia && hmpHud.count ? 'Notes ' + (player.song.countApprox && !(t === 0 && !player.playing) ? '≈ ' : '') + (t === 0 && !player.playing ? 0 : (player.song.playedCount ?? (0, media_view_js_1.countAt)(noteTimes, t))).toLocaleString() + ' / ' + (player.song.noteCount ?? noteTimes.length).toLocaleString() : ''); requestAnimationFrame(frame); }
requestAnimationFrame(function tick() { try {
    frame();
}
catch (e) {
    error(e);
} });
let recent = [];
async function refreshRecent() { recent = await (0, recent_js_1.recentFiles)(); $('recent').replaceChildren(new Option('Select', ''), ...recent.map(r => new Option(r.file.name, r.id))); }
refreshRecent().catch(() => { });
$('recent').onchange = () => run(async () => { const row = recent.find(r => r.id === $('recent').value); if (row)
    await files([row.file], { open: true }); });
$('clearrecent').onclick = () => run(async () => { await (0, recent_js_1.clearRecent)(); await refreshRecent(); });
const midi_devices_js_1 = require("./midi-devices.js");
let access;
const midiStatus = message => { $('midistatus').textContent = message; status(message); };
function refreshOutputs() { const id = $('midioutput').value, ports = (0, midi_devices_js_1.describeMidiOutputs)(access); $('midioutput').replaceChildren(new Option('Wave Based Internal', ''), new Option('MIDI Event Based Internal', 'internal-mev'), ...ports.map(o => new Option(o.name, o.id))); if (id === '' || id === 'internal-mev' || ports.some(o => o.id === id))
    $('midioutput').value = id;
else {
    player.pause();
    player.invalidatePCM();
    player.output = null;
    player.realtimeMode = true;
    $('midioutput').value = 'internal-mev';
} midiStatus(ports.length ? 'MIDI permission granted · Outputs: ' + ports.length + '. Select a device from the list.' : 'MIDI permission granted, but no output devices found. Select MIDI Event Based Internal to play without a device.'); }
$('midiaccess').onclick = async () => { const button = $('midiaccess'); button.disabled = true; midiStatus('Checking MIDI permissions and outputs…'); try {
    const next = await (0, midi_devices_js_1.requestMidiDevices)(navigator, window.isSecureContext);
    if (access)
        access.onstatechange = null;
    access = next;
    access.onstatechange = refreshOutputs;
    refreshOutputs();
}
catch (e) {
    midiStatus('MIDI access failed: ' + e.name + ' — ' + e.message);
}
finally {
    button.disabled = false;
} };
$('midioutput').onchange = async () => { const select = $('midioutput'); select.disabled = true; try {
    player.pause();
    player.invalidatePCM();
    player.output = null;
    player.realtimeMode = select.value === 'internal-mev';
    player.realtimeRate = +$('rate').value;
    if (player.realtimeMode) {
        midiStatus('MIDI Event Based Internal selected — no MIDI permission needed');
        return;
    }
    const out = access?.outputs.get(select.value);
    if (out) {
        midiStatus('Connecting MIDI device: ' + (out.name || out.id));
        await out.open();
        player.output = new web_midi_js_1.MidiOutput(ctx, out);
        if (player.song && !player.audioBuffer && !player.video)
            await prepareMev(player.song);
        midiStatus('MEV playback ready: ' + (out.name || out.id));
    }
    else {
        select.value = '';
        midiStatus('Wave Based Internal selected');
    }
}
catch (e) {
    player.output = null;
    select.value = '';
    midiStatus('MIDI connection failed: ' + e.name + ' — ' + e.message);
}
finally {
    select.disabled = false;
} };
$('rate').onchange = () => { player.pause(); player.invalidatePCM(); player.realtimeRate = +$('rate').value; if (rawSong) {
    original = (0, hmp_rules_js_1.retimeSong)(rawSong, +$('rate').value);
    player.load(hmpReverse() ? (0, extras_js_1.reverseSong)(original) : original);
    $('seek').max = original.duration || 1;
} };
async function exportStreaming(song, rate, signal) {
    const channels = +$('wavchannels').value, reverse = hmpReverse(), gain = synth.master.gain.value * hmpSongGainOf(song), lim = hmpSongLimited(song), speed = player.speed, pitch = player.pitch;
    const mode = player.realtimeMode ? 'mev-pcm' : 'pcm';
    const key = await (0, pcm_cache_js_1.pcmCacheKey)(song.file, synth.font.rawBuffer, JSON.stringify(['v89-sf2-midi-stereo', channels, mode, rate, speed, pitch, reverse, synth.options, synth.tuning, synth.reference, synth.autoTuning, synth.mirror]));
    signal.throwIfAborted();
    const cached = player.pcmJob;
    let raw = cached?.stride===channels && cached?.reusable && !cached.closed && !cached.pending && !cached.seekReconstructed && cached.startOffset === 0 && cached.mode === mode && cached.rate === rate && cached.speed === speed && cached.reverse === reverse ? cached.samples : await (0, pcm_cache_js_1.readPCMCache)(key, 0, rate);
    const expected = Math.max(1, (mode === 'pcm' && rate === 22050 && speed === 1 ? Math.round(song.duration * rate) : Math.ceil(song.duration / speed * rate)));
    if (raw?.length !== expected*channels)
        raw = null;
    if (!raw) {
        const wasm = await (await embeddedFetch("wasm/core.wasm", { signal })).arrayBuffer();
        const pool = new large_pcm_js_1.PCMWorkers(), abort = () => pool.close();
        signal.addEventListener('abort', abort, { once: true });
        try {
            signal.throwIfAborted();
            const opts = {...(0,large_pcm_js_1.synthesisOptions)(synth,rate,speed,pitch,0,song.duration,mode),stereo:channels===2}, { remaining, workers } = await pool.init(song, synth, opts, wasm, (p) => status(`Encoding MIDI events ${(p * 100).toFixed(1)}%`));
            if (remaining * channels * 4 > 512 * 1024 * 1024)
                throw Error('WAV output memory limit exceeded');
            raw = new Float32Array(remaining*channels);
            for (let i = 0; i < remaining;) {
                signal.throwIfAborted();
                const { result } = await pool.chunk(Math.min(16384, remaining - i), false);
                if (reverse) {
                    for(let j=0;j<result.length/channels;j++)for(let c=0;c<channels;c++)raw[(remaining-i-j-1)*channels+c]=result[j*channels+c];
                }
                else
                    raw.set(result,i*channels);
                i += result.length/channels;
                status(`WAV conversion ${(i / remaining * 100).toFixed(1)}% · ${workers} workers`);
            }
        }
        finally {
            signal.removeEventListener('abort', abort);
            abort();
        }
        signal.throwIfAborted();
        await (0, pcm_cache_js_1.writePCMCache)(key, 0, rate, raw);
    }
    const voice=await prepareVocal(song);signal.throwIfAborted();
    const frames=raw.length/channels,planes=Array.from({length:channels},()=>new Float32Array(frames));
    for(let c=0;c<channels;c++){
        let p=planes[c];for(let i=0;i<frames;i++){if(!(i&65535)){await new Promise(r=>setTimeout(r,0));signal.throwIfAborted();}p[i]=raw[i*channels+c];}
        if(voice)p=(0,singing_js_1.mixVocal)(p,voice,0,rate,reverse);
        if(lim)for(let i=0;i<frames;i++)p[i]=hmpSoftLimit(p[i]*gain);else for(let i=0;i<frames;i++)p[i]=Math.max(-1,Math.min(1,p[i]*gain));planes[c]=p;
    }
    return {numberOfChannels:channels,length:frames,sampleRate:rate,getChannelData:c=>planes[c]};
}
// Additional media controls. File drops share the same open/playlist path.
document.addEventListener('dragover', e => { if (e.dataTransfer?.types.includes('Files')) {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
} });
document.addEventListener('drop', e => { if (e.dataTransfer?.files.length) {
    e.preventDefault();
    try { globalThis.hmpDropEntries = { list: [...e.dataTransfer.files], ents: [...e.dataTransfer.items].map(i => i.webkitGetAsEntry?.()).filter(Boolean) }; } catch { globalThis.hmpDropEntries = null; }
    let list = [...e.dataTransfer.files]; const hs = hmpDropHandles(e.dataTransfer), dirEnts = [], dirFiles = new Set();
    try { const its = [...e.dataTransfer.items].filter(i => i.kind === 'file'); its.forEach((it, i) => { const en = it.webkitGetAsEntry?.(); if (en?.isDirectory && list[i]) { dirEnts.push(en); dirFiles.add(list[i]); } }); } catch { /* no folder support */ }
    run(async () => { if (dirEnts.length) { list = list.filter(f => !dirFiles.has(f)).concat(await hmpReadDroppedFolders(list, dirEnts)); if (!list.length) return; } await hmpTagDropped(hs, list); await files(list); });
} });
const compressorUpdate = () => { player.setCompressor($('media-compressor').checked, Number($('compressor-threshold').value), Number($('compressor-ratio').value)); };
for (const id of ['media-compressor', 'compressor-threshold', 'compressor-ratio'])
    $(id).oninput = compressorUpdate;
$('media-compressor').addEventListener('input', () => clearPlaybackCurve('media-compressor'));
// Optional video-color loading must not prevent image/document opening.
const colorDefaults = globalThis.HMPVideoColor?.defaults ?? Object.freeze({ brightness: 100, contrast: 100, saturation: 100, gamma: 1, hue: 0 });
globalThis.HMPVideoColor ??= { defaults: colorDefaults, filter: () => '' };
globalThis.HMPEditorFx = Object.assign(globalThis.HMPEditorFx || {}, { createMediaEffects: require('./media-effects.js').createMediaEffects, eqBins: require('./media-eq.js').eqBins }); // shared with hmp-editor-fx.js, which adds the picture looks to the same object
function applyVideoColor() { const v = {}; for (const k of Object.keys(colorDefaults)) {
    const id = 'video-' + k, points = playbackCurves.get(playbackCurveFile())?.[id];
    const duration = playbackDuration();
    v[k] = points?.length && duration > 0
        ? HMPPlaybackGraph.value(points, Math.min(1, Math.max(0, player.time / duration)), playbackScalar(id))
        : Number($(id).value);
    $('video-' + k + '-value').textContent = v[k];
} const css=globalThis.HMPVideoColor.filter(v,$('video-gamma-filter'));$('video').style.filter=css;const cv=player.segmentedMedia?.video?.canvas;if(cv)cv.style.filter=css; }
for (const k of Object.keys(colorDefaults))
    $('video-' + k).oninput = applyVideoColor;
$('video-color-reset').onclick = () => { for (const [k, v] of Object.entries(colorDefaults))
    $('video-' + k).value = v; applyVideoColor(); };
let metadataURL = null;
function clearMetadata() { if (metadataURL)
    URL.revokeObjectURL(metadataURL); metadataURL = null; $('metadata-cover').hidden = true; $('metadata-cover').removeAttribute('src'); hmpCoverArt(false);$('corner-cover').removeAttribute('src'); $('metadata-fields').replaceChildren(); $('bookmark-list').replaceChildren(); $('bookmark-save').disabled = true; $('bookmark-add').disabled = true; }
async function showMetadata(file, token) { const meta = await hmpMetadata(file); if (token !== mediaGeneration)
    return; const list = $('metadata-fields'); list.replaceChildren(); const row = (k, v) => { if (v === undefined || v === '')
    return; const dt = document.createElement('dt'), dd = document.createElement('dd'); dt.textContent = k; dd.textContent = String(v); list.append(dt, dd); }; row('File', file.name); row('Size', file.size.toLocaleString() + ' bytes'); row('Duration', fmt(player.song?.duration || 0)); for (const [k, l] of [['title', 'Title'], ['artist', 'Artist'], ['album', 'Album'], ['genre', 'Genre'], ['year', 'Year'], ['track', 'Track']])
    row(l, meta[k]); if (meta.cover) {
    metadataURL = URL.createObjectURL(meta.cover);
    $('metadata-cover').src = metadataURL;
    $('metadata-cover').hidden = false;if(player.audioBuffer){$('corner-cover').src=metadataURL;hmpCoverArt(true);}
} }
const bookmarkMemory = new Map();
function bookmarkKey() { if (hmpVisualSession) return null; const f = playlist.items.find(x => x.id === loadedEntry)?.file; return f ? 'hmp-bookmarks:' + JSON.stringify([f.name, f.size, f.lastModified]) : null; }
function readBookmarks(key) { if (!key)
    return []; if (bookmarkMemory.has(key))
    return bookmarkMemory.get(key); try {
    const a = JSON.parse(localStorage.getItem(key) || '[]');
    return Array.isArray(a) ? a.filter(x => Number.isFinite(x.time)) : [];
}
catch {
    return [];
} }
function writeBookmarks(key, rows) { bookmarkMemory.set(key, rows); try {
    localStorage.setItem(key, JSON.stringify(rows));
}
catch {
    status('Bookmarks are available for this session only.');
} }
function renderBookmarks() { const key = bookmarkKey(), list = $('bookmark-list'); list.replaceChildren(); $('bookmark-save').disabled = !key; $('bookmark-add').disabled = !key; for (const b of readBookmarks(key)) {
    const li = document.createElement('li'), jump = document.createElement('button'), del = document.createElement('button');
    jump.textContent = fmt(b.time) + ' · ' + (b.label || 'Bookmark');
    jump.onclick = () => run(() => player.seek(b.time));
    del.textContent = '×';
    del.title = 'Remove bookmark';
    del.onclick = () => { writeBookmarks(key, readBookmarks(key).filter(x => x.id !== b.id)); renderBookmarks(); };
    li.append(jump, del);
    list.append(li);
} }
function saveBookmark() { const key = bookmarkKey(); if (!key)
    return; const rows = readBookmarks(key).slice(), time = player.time; rows.push({ id: Date.now() + ':' + Math.random(), time, label: 'Bookmark ' + (rows.length + 1) }); rows.sort((a, b) => a.time - b.time); writeBookmarks(key, rows); renderBookmarks(); status('Bookmark saved at ' + fmt(time)); }
$('bookmark-add').onclick = $('bookmark-save').onclick = saveBookmark;
for (const b of document.querySelectorAll('[data-dialog="bookmarks"]'))
    b.addEventListener('click', renderBookmarks);
renderBookmarks();
async function hmpRenderScorePdf(signal) {
    if (!original) throw Error('Open a MIDI file first.');
    const source = original;
    if (!sheetReady(source)) await prepareSheet(source, true);
    signal.throwIfAborted();
    if (sheet.win) throw Error('Printing the score is available for pieces up to 8 MB and 2 hours. This piece shows its score while it plays.');
    if (original !== source || !sheet.pages?.length) throw Error('No score pages are available.');
    const pages = sheet.pages;
    $('score-pdf').disabled = true;
    try {
    const plan = sheet.layerPlan, info = { pages: pages.length, sourceHeight: (sheet.sourceLayout?.height || 0) + 26 };
    let layout = (0, score_pdf_js_1.scorePDFLayout)(plan, info), hi = null;
    // Print layout: render the pages again at print resolution and print measure width (falls back to the on-screen pages).
    try {
        hi = await sheet.exportPages(layout.scale, layout.measureWidth, p => status('Rendering print-resolution score ' + Math.round(p * 100) + '%'));
    }
    catch {
        hi = null;
    }
    if (original !== source || sheet.song !== source || sheet.layerPlan !== plan) {
        hi?.dispose();
        throw Error('The score changed during export.');
    }
    if (!hi)
        layout = (0, score_pdf_js_1.scorePDFLayout)(plan, { ...info, onScreen: true });
    let blob;
    try {
        blob = await (0, score_pdf_js_1.scorePDF)(hi?.pages || pages, p => status('Exporting score PDF ' + Math.round(p * 100) + '%'), plan, { title: name.replace(/\.midi?$/i, ''), layout });
    }
    finally {
        hi?.dispose();
    }
    signal.throwIfAborted();
    return blob;
    } finally {
        conversionUI();
    }
}
// Runs inside the existing app module so the source comes from the loaded entry.
{
    const dialog = $('dlg-save-as'), form = $('save-as-form');
    const filename = $('save-as-name'), format = $('save-as-format');
    const message = $('save-as-status'), submit = $('save-as-submit');
    const formats = {
        midi: ['mid', 'wav', 'pdf'],
        audio: ['wav', 'mp3', 'webm', 'flac', 'ogg', 'opus', 'm4a', 'aiff', 'wma'],
        video: ['avi', 'mp4', 'webm', 'mkv', 'mov', 'gif', 'webp', 'apng', 'mp3', 'wav', 'flac', 'opus', 'm4a'],
        document: ['pdf'],
        sheet: ['csv', 'tsv'],
        docedit: [],
        exe: ['asm', 'wat', 'txt'],
        image: ['bmp', 'gif', 'jpg', 'pdf', 'png', 'tif', 'webp'],
        cad: ['png'],
    };
    let source, job;
    const saveMode = $('save-as-mode');
    const emptyCurves = () => ({speed:[],pitch:[],chorus:[],reverb:[]});
    // MIDI graphs (the "..." buttons of the Play settings rows) live in playbackCurves, like the audio/video graphs.
    // Speed, pitch (and, for Save As only, chorus/reverb as CC93/CC91) become the MIDI automation events that the
    // prepared-audio player and Save As both write. Percent points are scaled to the automation units here.
    function midiGraph(file, id, scale, min, max) {
        const pts = playbackCurves.get(file)?.[id];
        if (!pts?.length) return [];
        let p = HMPVideoFx?.norm ? HMPVideoFx.norm(pts) : pts;
        if (p.length > 512) { // dense step/smooth points: resample to the automation point limit
            const n = 512; p = Array.from({length: n}, (_, i) => { const x = i / (n - 1); return {x, y: HMPPlaybackGraph.value(p, x, 0)}; });
        }
        return p.map(q => ({x: q.x, y: Math.min(max, Math.max(min, q.y * scale))}));
    }
    function midiCurves(file, forExport = true) {
        const reverse = hmpReverse();
        const live = reverse ? emptyCurves() : {speed: midiGraph(file, 'speed', .01, .1, 5), pitch: midiGraph(file, 'pitch', 1, -48, 48), chorus: [], reverb: []};
        if (forExport && !reverse) { live.chorus = midiGraph(file, 'media-chorus', 1.27, 0, 127); live.reverb = midiGraph(file, 'media-reverb', 1.27, 0, 127); }
        const c = HMPMidiAutomation.curves(live);
        if(player.signedSpeed===0)throw Error("Zero speed cannot be represented as a finite export duration.");
        if (!c.speed.length && player.speed !== 1) c.speed=[{x:0,y:player.speed}];
        if (!c.pitch.length && player.pitch !== 0) c.pitch=[{x:0,y:player.pitch}];
        return c;
    }
    player.automationCurves=song=>{
        if(!song?.streaming||song.reverse||player.signedSpeed<=0)return null;
        const g=playbackCurves.get(song.file);if(!g?.speed?.length&&!g?.pitch?.length)return null;
        return midiCurves(song.file,false);
    };
    // MIDI -> WAV: the listening chain (volume, balance, noise reduction, EQ, chorus, reverb, compressor), static values and graphs,
    // rendered offline by HMPMidiRenderFx. null when nothing of it is set (then the plain render is written, unchanged).
    function midiFxPlan(file, rate) {
        if (!globalThis.HMPMidiRenderFx || !globalThis.HMPPlaybackGraph || hmpReverse() || !(playbackDuration() > 0)) return null;
        const all = playbackCurves.get(file) || {}, pts = id => all[id]?.length ? all[id] : null;
        const eqPts = player.mediaEQ || [], eqOn = eqPts.some(p => Math.abs(p.db) > 1e-8), duration = playbackDuration();
        const plan = {
            master: {pts: pts('volume'), base: synth.master.gain.value}, balance: {pts: pts('media-balance'), base: player.mediaBalance || 0},
            chorus: {pts: pts('media-chorus'), base: player.mediaChorus || 0}, reverb: {pts: pts('media-reverb'), base: player.mediaReverb || 0},
            noise: {pts: pts('media-noise'), base: player.mediaNoise || 0}, compressor: {pts: pts('media-compressor'), base: player.mediaCompressor ? 1 : 0},
            threshold: player.compressorThreshold ?? -24, ratio: player.compressorRatio ?? 4,
            eq: eqOn ? require("./media-eq.js").eqBins(eqPts, 2048, rate) : null,
            songGain: hmpSongGainOf(original), limited: hmpSongLimited(original), duration,
            clock: HMPPlaybackGraph.audioClock(duration, {speed: pts('speed') || undefined, pitch: []}, player.speed || 1, 0).source,
        };
        return HMPMidiRenderFx.isNeutral(plan) ? null : plan;
    }
    // Time graphs (curves) of the open file, under the short names the Save As worker uses.
    const curveNames = {speed:'speed',pitch:'pitch',volume:'volume','media-balance':'balance','media-chorus':'chorus','media-reverb':'reverb',
        'video-brightness':'brightness','video-contrast':'contrast','video-saturation':'saturation','video-gamma':'gamma','video-hue':'hue',
        'video-rotation':'rotation','video-scale-x':'scaleX','video-scale-y':'scaleY'};
    function mediaFxCurves(file) {
        const all = playbackCurves.get(file) || {}, bases = playbackCurveBases.get(file) || {}, curves = {}, curveBase = {};
        for (const [id, name] of Object.entries(curveNames)) if (all[id]?.length) {
            curves[name] = all[id].map(p => p.m ? {x: p.x, y: p.y, m: p.m} : {x: p.x, y: p.y});
            if (bases[id] !== undefined) curveBase[name] = Number(bases[id]);
        }
        return {curves, curveBase};
    }
    function mediaFxSnapshot(file) {
        const graph = mediaFxCurves(file);
        if (player.signedSpeed < 0) delete graph.curves.speed; // the preview ignores a speed graph in reverse
        return {...graph, ...mediaFxFixed(), speed: graph.curves.speed ? 1 : (player.signedSpeed ?? player.speed)};
    }
    function mediaFxFixed() {
        return {speed:player.signedSpeed??player.speed,pitch:player.pitch||0,gain:synth.master.gain.value,
            balance:player.mediaBalance||0,chorus:player.mediaChorus||0,reverb:player.mediaReverb||0,noise:player.mediaNoise||0,
            compressor:!!player.mediaCompressor,threshold:player.compressorThreshold,ratio:player.compressorRatio,
            eq:(player.mediaEQ||[]).map(p=>({...p})),audioStreamIndex:player.segmentedMedia?.source?.audioStreamIndex??undefined,
            color:Object.fromEntries(Object.keys(colorDefaults).map(k=>[k,Number($('video-'+k).value)])),
            rotation:Number($('video-rotation')?.value??0),scaleX:Number($('video-scale-x')?.value??100),scaleY:Number($('video-scale-y')?.value??100)};
    }
    // Firefox can report readyState 4 with a 0x0 picture for a moment (busy machine, Ogg/Theora): that is not proof of "no picture".
    // Before Save As decides video or audio, give the size a moment to appear; a file whose Ogg headers declare Theora/VP8 is video regardless.
    // Each file waits at most once (a real sound-only video then opens Save As at once), and Ogg headers answer without waiting.
    const hmpKnownVideo = new WeakSet(), hmpSettledKind = new WeakSet();
    let hmpSettling = false;
    async function hmpSettleVideoKind() {
        const v = player.video, file = playlist.items.find(item => item.id === loadedEntry)?.file;
        if (!file || !v || v.readyState < 2 || v.videoWidth > 0 || player.segmentedMedia?.video || hmpSettledKind.has(file)) return;
        if (await hmpOggHasVideo(file)) { hmpKnownVideo.add(file); hmpSettledKind.add(file); return; }
        for (let i = 0; i < 20 && v.videoWidth === 0 && player.video === v; i++) await new Promise(r => setTimeout(r, 100));
        if (player.video !== v) return; // another file was opened meanwhile
        if (v.videoWidth > 0) hmpKnownVideo.add(file);
        hmpSettledKind.add(file);
    }
    function currentSource() {
        if (recAudioMode.controls) return null;
        const file = playlist.items.find(item => item.id === loadedEntry)?.file;
        const mediaKind = hmpMediaKind();
        const audioOnlyElement = player.video?.readyState >= 2 && player.video.videoWidth === 0 && !player.segmentedMedia?.video && !hmpKnownVideo.has(file);
        let kind = mediaKind === 'video' && audioOnlyElement ? 'audio' : mediaKind;
        // Spreadsheets shown in the grid can be saved as CSV/TSV with the user's edits applied.
        // A sheet that holds dropped pictures is saved by its picture editor (docedit path); otherwise as CSV / TSV by the grid.
        if (kind === 'document' && hmpVisualSession?.container?.querySelector?.('.hsg')?.hmpSheet) kind = hmpVisualSession.docEdit?.mode === 'sheet' && hmpVisualSession.docEdit.pictureCount() > 0 ? 'docedit' : 'sheet';
        else if (kind === 'document' && hmpVisualSession?.docEdit?.dirty()) kind = 'docedit';
        else if (kind === 'document' && hmpVisualSession?.container?.querySelector?.('.hxe')?.__hmpExe) kind = 'exe';
        if (!file || !formats[kind]) return null;
        return { file, kind, generation: mediaGeneration, visual: hmpVisualSession };
    }

    function extensionMatches(actual, expected) {
        const aliases = [
            ['mid', 'midi'], ['wav', 'wave', 'rf64', 'bw64'], ['aif', 'aiff', 'aifc'],
            ['ogg', 'oga', 'ogv', 'opus', 'spx'], ['jpg', 'jpeg'], ['tif', 'tiff'],
            ['mp4', 'm4a', 'm4b', 'm4p', 'm4v', '3gp', '3g2', 'f4v', 'f4a', 'f4b', 'ismv', 'mj2'],
            // Same container under another name: hmpSniff reports the left-hand type for all of these.
            ['mkv', 'mka', 'mk3d', 'webm', 'weba'], ['png', 'apng'], ['heif', 'heic'], ['bmp', 'dib'], ['pdf', 'ai'],
            ['mpg', 'mpeg', 'vob', 'm1v', 'm2v', 'mpe'], ['asf', 'wma', 'wmv'],
            ['docx', 'docm', 'dotx', 'dotm'], ['xlsx', 'xlsm', 'xltx', 'xltm'],
            ['pptx', 'pptm', 'ppsx', 'ppsm', 'potx', 'potm'],
            ['odt', 'ott'], ['ods', 'ots'], ['odp', 'otp'], ['odg', 'otg'],
        ];
        return actual === expected || aliases.some(group => group.includes(actual) && group.includes(expected));
    }

    const diskOutputs = new WeakMap();

    async function removeStage(directory, name) {
        // Worker termination can release the synchronous file lock shortly after abort.
        for (let attempt = 0; attempt < 5; attempt++) {
            try {
                await directory.removeEntry(name);
                return;
            } catch (e) {
                if (e.name === 'NotFoundError') return;
                if (attempt === 4) return; // The next export prunes abandoned files.
                await new Promise(resolve => setTimeout(resolve, 100 * (attempt + 1)));
            }
        }
    }

    async function createStage(ext, label = 'Audio/video conversion') {
        let directory;
        try {
            const root = await navigator.storage.getDirectory();
            directory = await root.getDirectoryHandle('hmp-save-as', { create: true });
        } catch (e) {
            throw Error(label + ' requires browser private file storage (OPFS): ' + e.message);
        }
        // Browser downloads can still be reading the previous snapshot. Only
        // discard old exports here, and restrict cleanup to our own namespace.
        const cutoff = Date.now() - 24 * 60 * 60 * 1000;
        for await (const [name, entry] of directory.entries()) {
            const match = /^stage-(\d+)-[a-f0-9-]+\.[a-z0-9]+$/.exec(name);
            if (match && Number(match[1]) < cutoff && entry.kind === 'file')
                void removeStage(directory, name);
        }
        const name = 'stage-' + Date.now() + '-' + crypto.randomUUID() + '.' + ext;
        const target = await directory.getFileHandle(name, { create: true });
        return { target, cleanup: () => removeStage(directory, name) };
    }

    async function stageDocumentPdf(signal, render, validate) {
        const stage = await createStage('pdf', 'Disk-backed PDF export');
        let stream, committed = false;
        try {
            signal.throwIfAborted();
            if (typeof stage.target.createWritable !== 'function')
                throw Error('Full PDF export above 32 MiB requires writable browser private file storage (OPFS).');
            stream = await stage.target.createWritable();
            let size = 0;
            await render(async chunk => {
                signal.throwIfAborted();
                size += chunk.byteLength;
                await stream.write(chunk);
            });
            signal.throwIfAborted();
            await stream.close();
            stream = null;
            const output = await stage.target.getFile();
            if (!size || output.size !== size) throw Error('The staged PDF is empty or incomplete.');
            if (validate) await validate(output, signal);
            signal.throwIfAborted();
            diskOutputs.set(output, stage.cleanup);
            committed = true;
            return output;
        } finally {
            if (stream) await stream.abort().catch(() => {});
            if (!committed) await stage.cleanup();
        }
    }

    async function stageMidi(file, curves, signal) {
        const stage = await createStage('mid', 'Streaming MIDI export');
        let stream, committed = false;
        try {
            signal.throwIfAborted();
            stream = await stage.target.createWritable();
            const size = await HMPMidiAutomation.exportMidi(file, curves, signal, stream, text => { message.textContent = text; });
            signal.throwIfAborted();
            await stream.close(); stream = null;
            const output = await stage.target.getFile();
            if (output.size !== size) throw Error('MIDI export size mismatch');
            diskOutputs.set(output, stage.cleanup); committed = true; return output;
        } finally {
            if (stream) await stream.abort().catch(()=>{});
            if (!committed) await stage.cleanup();
        }
    }

    // Compile the exact same automation events as Save As MID, but keep the
    // intermediate MIDI in OPFS. Do not load it into the player or its caches.
    async function writeAutomatedMidiWav(src, settings, externalSignal, stream) {
        if (!globalThis.HMPStreamWav || !globalThis.HMPMidiAutomation) throw Error('Streaming MIDI/WAV modules are unavailable.');
        if (settings.vocal) throw Error('Disable lyric singing for streaming automation WAV export; the singing engine is not incremental.');
        const verify = () => { if (mediaGeneration!==src.generation || original?.file!==src.file) throw new DOMException('The open MIDI changed','AbortError'); };
        verify();
        if (activeConversion?.speculative && !player.playing && !player.starting && !player.liveStream) activeConversion.controller.abort();
        return convert('Automated MIDI WAV export',async signal=>{
            const font = settings.font || synth.font;
            if(!font?.rawBuffer) throw Error('An SF2 soundfont with raw data is required.');
            const renderSettings={...settings.synthesis,font};
            let midi=src.file, staged=null, client=null, pool=null;
            const stop=()=>{client?.close();pool?.close();};signal.addEventListener('abort',stop,{once:true});
            try {
                verify();signal.throwIfAborted();
                if(Object.values(settings.curves).some(a=>a.length)) midi=staged=await stageMidi(src.file,settings.curves,signal);
                verify();signal.throwIfAborted();
                const wasm=await(await embeddedFetch('wasm/core.wasm',{signal})).arrayBuffer();signal.throwIfAborted();
                // Scan only the fields needed for the existing PCMWorkers producer.
                // No duration-sized onset table, lyrics, full packed MEV or whole PCM.
                const cacheBytes=16*1024*1024;
                client=new mev_client_js_1.MevClient(makeWorker('large-midi-worker.js'));
                const {result}=await client.request('scanWav',{file:midi,wasm,rate:settings.rate,midiCacheBytes:cacheBytes},p=>{message.textContent='Scanning automated MIDI '+(p.progress*100).toFixed(1)+'%';});
                client.close();client=null;verify();signal.throwIfAborted();
                if(!Number.isFinite(result.duration)||result.duration<0)throw Error('Invalid MIDI duration');
                const song={...result,file:midi,streaming:true};
                pool=new large_pcm_js_1.PCMWorkers();
                // Automation already changes FF51, E0/RPN, CC91/93. Neutralize
                // the player speed/pitch here so they are never applied twice.
                const opts={...(0,large_pcm_js_1.synthesisOptions)(renderSettings,settings.rate,1,0,0,song.duration,'pcm'),stereo:settings.channels===2,exportCacheBytes:cacheBytes};
                const {remaining}=await pool.init(song,renderSettings,opts,wasm,p=>{message.textContent='Preparing WAV '+(p*100).toFixed(1)+'%';});
                verify();signal.throwIfAborted();
                // With listening effects set, the stage applies gain, limiter and the chain itself (same order as the live player).
                const fx=settings.fx&&!settings.reverse?HMPMidiRenderFx.createStage({plan:settings.fx,rate:settings.rate,channels:settings.channels,frames:remaining,limit:hmpSoftLimit,signal,check:verify,createMediaEffects:require("./media-effects.js").createMediaEffects,pull:async n=>(await pool.chunk(n,false)).result}):null;
                return await HMPStreamWav.write({frames:fx?fx.frames:remaining,rate:settings.rate,channels:settings.channels,sink:stream,signal,check:verify,reverse:settings.reverse,gain:fx?1:settings.gain,limit:!fx&&settings.limited?hmpSoftLimit:null,pull:fx?fx.pull:async n=>(await pool.chunk(n,false)).result,progress:(n,total)=>{message.textContent='Rendering WAV '+(n/total*100).toFixed(1)+'%';}});
            } finally {
                signal.removeEventListener('abort',stop);stop();
                if(staged)await diskOutputs.get(staged)?.();
            }
        },externalSignal);
    }
    async function stageAutomatedMidiWav(src,settings,signal) {
        const stage=await createStage('wav','Streaming automation WAV export');let stream,committed=false;
        try {
            signal.throwIfAborted();stream=await stage.target.createWritable();
            const size=await writeAutomatedMidiWav(src,settings,signal,stream);
            signal.throwIfAborted();await stream.close();stream=null;
            const output=await stage.target.getFile();if(output.size!==size)throw Error('WAV export size mismatch');
            diskOutputs.set(output,stage.cleanup);committed=true;return output;
        } finally {if(stream)await stream.abort().catch(()=>{});if(!committed)await stage.cleanup();}
    }

    async function writeRasterPNG(raster, fx, signal, stream, checkSource = () => {}) {
        const cv = document.createElement('canvas'), src = document.createElement('canvas');
        cv.height = src.height = 1;
        const ctx = cv.getContext('2d'), sc = src.getContext('2d');
        if (!ctx || !sc) throw Error('Canvas 2D is unavailable.');
        const still = HMPVideoColor.still, css = still.css(fx), lut = still.gammaTable(fx.gamma), needsCSS = still.needsCss(fx); // shared with the converter and Paint
        try {
            await HMPStreamPNG.encode(raster.width, raster.height, async (x,y,n) => {
                checkSource(); signal.throwIfAborted();
                const a = await raster.render({x,y,w:n,h:1,cols:n,rows:1,colorSpace:'srgb'},signal);
                checkSource(); signal.throwIfAborted();
                if (cv.width !== n) { cv.width = n; src.width = n; }
                sc.putImageData(new ImageData(a,n,1),0,0);
                ctx.clearRect(0,0,n,1);
                if (needsCSS) still.setFilter(ctx, css);
                ctx.drawImage(src,0,0);ctx.filter='none';
                const pixels = ctx.getImageData(0,0,n,1).data;
                if (lut) still.applyTable(pixels, lut);
                return new Uint8Array(pixels.buffer,pixels.byteOffset,pixels.byteLength);
            }, a=>{checkSource(); return stream.write(a);}, signal, (y,h)=>{message.textContent='Encoding PNG row '+y+' / '+h;});
            checkSource(); signal.throwIfAborted();
        } finally { cv.width=src.width=0; }
    }

    async function streamRasterPNG(raster, fx, signal) {
        const stage = await createStage('png', 'Streaming PNG export');
        let stream, committed = false;
        try {
            stream = await stage.target.createWritable();
            await writeRasterPNG(raster,fx,signal,stream);
            await stream.close(); stream=null;
            const output=await stage.target.getFile(); diskOutputs.set(output,stage.cleanup);committed=true;return output;
        } finally {
            if(stream)await stream.abort().catch(()=>{});
            if(!committed)await stage.cleanup();
        }
    }

    async function encodeMedia(file, kind, ext, signal, effects=null) {
        const core = await hmpBundledCodecCore(signal);
        signal.throwIfAborted();
        const stage = kind === 'image' ? null : await createStage(ext);
        let worker, retained = false;const scratch=[];
        try {
            signal.throwIfAborted();
            const reverseTargets={};
            if(effects?.speed<0||['speed','pitch','balance','chorus','reverb'].some(k=>effects?.curves?.[k]?.length)){for(const key of [...(kind==='video'||effects?.speed>0?['video','audio']:['audio']),...(effects?.speed<0&&Object.keys(effects?.curves||{}).length?['extra']:[])]){signal.throwIfAborted();const tmp=await createStage(key==='video'?'yuv':'f32','Reverse media export');scratch.push(tmp);reverseTargets[key]=tmp.target;}}
            signal.throwIfAborted();worker = new Worker(new URL('hmp-save-as-worker.js', location.href));
            const data = await new Promise((resolve, reject) => {
                signal.addEventListener('abort', () => reject(signal.reason), { once: true, signal });
                worker.onmessage = ({ data }) => {
                    if (data.needExtraCore) { worker.postMessage({ extraAck: true }); hmpBundledExtraCore(signal).then(c => worker.postMessage({ extraCore: c }), () => worker.postMessage({ extraCore: null })); }
                    else if (data.error) reject(Error(data.error));
                    else if (data.data || data.size) resolve(data);
                    else if (data.stage) { message.textContent = data.stage; globalThis.hmpEncodeHook?.({ stage: data.stage }); }
                    else if (typeof data.progress === 'number') { message.textContent = message.textContent.replace(/ \d+%$/, '') + ' ' + Math.round(data.progress * 100) + '%'; globalThis.hmpEncodeHook?.({ progress: data.progress }); }
                };
                worker.onerror = e => reject(Error(e.message || 'Export worker failed.'));
                worker.onmessageerror = () => reject(Error('Could not read FFmpeg export response.'));
                worker.postMessage({ file, kind, ext, core, target: stage?.target, effects, reverseTargets, videoKbps: globalThis.hmpEncodeKbps || 0 });
            });
            signal.throwIfAborted();
            if (!stage) return new Blob([data.data], { type: data.type });
            const blob = await stage.target.getFile();
            if (blob.size !== data.size) throw Error('Export size did not match the disk output.');
            diskOutputs.set(blob, stage.cleanup);
            retained = true;
            return blob;
        } finally {
            worker?.terminate();
            for(const tmp of scratch)await tmp.cleanup();
            if (!retained) await stage?.cleanup();
        }
    }

    // Hook for the media editor: convert its rendered composition with the same bounded-memory Save As worker.
    globalThis.hmpConvertForEditor = async (file, kind, ext, signal, onEvent, options) => {
        globalThis.hmpEncodeHook = onEvent; globalThis.hmpEncodeKbps = options?.kbps || 0;
        try { return await encodeMedia(file, kind, ext, signal); } finally { globalThis.hmpEncodeHook = null; globalThis.hmpEncodeKbps = 0; }
    };

    function canvasBlob(canvas, type) {
        return new Promise((resolve, reject) => canvas.toBlob(blob => {
            if (blob?.size && blob.type === type) resolve(blob);
            else reject(Error('The browser could not encode ' + type + '.'));
        }, type, 0.92));
    }

    async function imageBlob(file, visual, ext, signal, fx) {
        const surface = visual?.container.querySelector('img, canvas'), raster = surface?.hmpSaveAsRaster;
        const width = raster?.width ?? surface?.naturalWidth ?? surface?.width;
        const height = raster?.height ?? surface?.naturalHeight ?? surface?.height;
        if (!width || !height) throw Error('Wait for the image to render, then try again.');
        if (raster && ext === 'png') return streamRasterPNG(raster, fx || {brightness:100,contrast:100,saturation:100,gamma:1,hue:0},signal);
        if (width * height > 32 * 1024 ** 2) throw Error('This output format requires a full canvas; use streaming PNG for large raster sources.');
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw Error('Could not create an image canvas.');
        fx ||= {brightness:100,contrast:100,saturation:100,gamma:1,hue:0};
        const still=HMPVideoColor.still,css=still.css(fx),needsCSS=still.needsCss(fx),lut=still.gammaTable(fx.gamma); // shared with the converter and Paint
        const setFilter=()=>{if(needsCSS)still.setFilter(ctx,css);};
        if (ext === 'jpg' || ext === 'bmp') {
            ctx.fillStyle = '#fff';
            ctx.fillRect(0, 0, width, height);
        }
        // At natural dimensions, canvas captures a GIF's default image or the displayed TIFF page.
        if (raster) {
            if (width * height > 1024 ** 2) throw Error('Viewport image sources can be converted up to 1 megapixel. Save the original file for larger images.');
            const pixels = await raster.render({ x: 0, y: 0, w: width, h: height, cols: width, rows: height, colorSpace: 'srgb' }, signal);
            signal.throwIfAborted();
            const source=document.createElement('canvas');source.width=width;source.height=height;source.getContext('2d').putImageData(new ImageData(pixels,width,height),0,0);setFilter();ctx.drawImage(source,0,0);ctx.filter='none';
        } else {
            setFilter();ctx.drawImage(surface, 0, 0);ctx.filter='none';
        }
        if(lut){const image=ctx.getImageData(0,0,width,height);still.applyTable(image.data,lut);ctx.putImageData(image,0,0)}
        if (ext === 'jpg') return canvasBlob(canvas, 'image/jpeg');
        const png = await canvasBlob(canvas, 'image/png');
        if (ext === 'png') return png;
        return encodeMedia(new File([png], 'image.png'), 'image', ext, signal);
    }

    async function exportFile(source, ext, signal, settings) {
        const { file, kind, visual } = source;
        const originalExt = hmpExtOf(file);
        if (kind === 'image' && globalThis.HMPConvertSaveAs?.handlesImage?.(ext, originalExt, settings.effects)) {
            return HMPConvertSaveAs.stage({ file, ext, settings, signal, createStage, diskOutputs, progress: p => { message.textContent = 'Converting… ' + p + '%'; }, check: () => { if (currentSource()?.file !== file) throw Error('The open file changed during export.'); } });
        }
        if (kind === 'cad' && globalThis.HMPConvertSaveAs?.handlesCad?.(ext, originalExt)) {
            return HMPConvertSaveAs.cadStage({ file, ext, signal, check: () => { if (currentSource()?.file !== file) throw Error('The open file changed during export.'); }, progress: p => { message.textContent = 'Converting… ' + p + '%'; }, createStage, diskOutputs });
        }
        if (settings.effects && kind === 'midi' && ['mid','midi'].includes(ext)) {
            if (settings.reverse) throw Error('Reverse MIDI export is not supported; turn reverse off or choose original copy.');
            if (settings.mixerChanged) throw Error('Channel mixer and tuning changes are not supported by MIDI automation export. Reset them or choose original copy.');
            if (!Object.values(settings.curves).some(a=>a.length)) return file;
            return stageMidi(file, settings.curves, signal);
        }
        if (settings.effects && kind === 'image') return imageBlob(file,visual,ext,signal,settings.imageFx);
        if (settings.effects && ['audio','video'].includes(kind)) return encodeMedia(file,kind,ext,signal,settings.mediaFx);
        if (kind === 'midi' && ext==='wav' && settings.streamWav) return stageAutomatedMidiWav(source,settings,signal);
        if (settings.effects && kind === 'midi' && !['mid','midi'].includes(ext)) throw Error('Save the automated MID and reopen it before exporting PDF.');
        if (ext === originalExt || (kind === 'midi' && ext === 'mid')) {
            const sniff = hmpSniff(new Uint8Array(await file.slice(0, 4096).arrayBuffer()));
            if (sniff?.ext && !extensionMatches(sniff.ext, ext)) {
                const guidance = ['audio', 'video', 'image'].includes(kind) ? ' Choose a different export format.' : '';
                throw Error('The file contents appear to be .' + sniff.ext + ', but the original extension is .' + ext + '.' + guidance);
            }
            return file;
        }
        if (kind === 'midi') {
            return ext === 'wav' ? hmpRenderMidiWav(signal) : hmpRenderScorePdf(signal);
        }
        if (kind === 'audio' || kind === 'video') return encodeMedia(file, kind, ext, signal);
        if (kind === 'image') return imageBlob(file, visual, ext, signal, settings.effects ? settings.imageFx : null);
        if (kind === 'cad') {
            const canvas = visual?.container.querySelector('canvas');
            if (!canvas?.width || !canvas.height || !canvas.dataset.hmpSaveAsReady) {
                throw Error('Wait for the CAD viewport to render, then try again.');
            }
            return canvasBlob(canvas, 'image/png');
        }
        if (kind === 'document' && globalThis.HMPConvertSaveAs?.handlesDoc?.(ext, originalExt)) {
                return HMPConvertSaveAs.docStage({ file, ext, originalExt, signal, check: () => { if (currentSource()?.file !== file) throw Error('The open file changed during export.'); }, progress: p => { message.textContent = 'Converting… ' + p + '%'; }, createStage, diskOutputs });
            }
            const budget = await import(new URL('visual-viewers/document-pdf-budget.mjs', location.href).href);
        const staged = file.size > budget.FULL_PDF_BUFFER_LIMIT;
        if (originalExt === 'hwp' || originalExt === 'hwpx') {
            const { exportHwpPdf } = await import(new URL('visual-viewers/office-region/hwp-save-as.mjs?v=4d0c361e', location.href).href);
            const render = write => exportHwpPdf(file, signal, (page, pages) => {
                message.textContent = 'Rendering PDF page ' + page + ' of ' + pages + '…';
            }, write);
            const canStage = typeof navigator.storage?.getDirectory === 'function' &&
                typeof globalThis.FileSystemFileHandle?.prototype.createWritable === 'function';
            return staged || canStage ? stageDocumentPdf(signal, render) : render();
        }
        const { exportOfficePdf, validateStagedOfficePdf } = await import(new URL('visual-viewers/office-wasm.mjs', location.href).href);
        const render = write => exportOfficePdf(file, signal, write);
        return staged ? stageDocumentPdf(signal, render, validateStagedOfficePdf) : render();
    }

    function updateFormat() {
        $('save-as-suffix').textContent = '.' + format.value;
        // Password box (shared component, merged into this dialog): only for formats that can be written with a password.
        { const host = $('save-as-pw'); if (source?.kind === 'docedit') import('./visual-viewers/password/save-password.mjs?v=5e2eb4bd').then(m => m.sync(host, { ext: format.value, decrypted: !!source.visual?.container?.dataset?.hmpDecrypted })); else host.hidden = true; }
        if (source.kind === 'docedit') {
            $('save-as-bom-row').hidden = true; saveMode.disabled = true;
            if (source.visual?.docEdit?.rebuildNote && !(format.value === 'txt' && source.visual.docEdit.mode !== 'text')) { message.textContent = source.visual.docEdit.rebuildNote; return; }
            message.textContent = format.value === 'txt' && source.visual?.docEdit?.mode !== 'text' ? 'Saves the text only (with your edits) as a plain TXT file. Layout and pictures are not kept.' : 'Saves a new file with your text edits. Everything else stays exactly as in the original, which is not changed.';
            return;
        }
        if (source.kind === 'exe') {
            $('save-as-bom-row').hidden = true; saveMode.disabled = true;
            message.textContent = format.value === 'dis' ? 'Saves the bytecode of every code object as a text listing, in the style of the dis module. The file is never run.' : format.value === 'jlst' ? 'Saves the bytecode of every method as a text listing, in the style of javap -c. The class is never run.' : format.value === 'wat' ? 'Saves the WebAssembly module as a text listing, one function at a time, in the style of wasm-dis. Large modules make a large file; you can cancel at any time. The module is never run.' : format.value === 'asm' ? 'Saves the assembly code as a text listing, one section at a time. Large programs can make a large file; you can cancel at any time. The program is never run.' : 'Saves the hex bytes of the section you are looking at in the Data tab as a text file.';
            return;
        }
        $('save-as-bom-row').hidden = !(source.kind === 'sheet' && format.value === 'csv');
        const converted = format.value !== hmpExtOf(source.file);
        saveMode.disabled = !['midi','audio','video','image'].includes(source.kind);
        message.textContent = source.kind === 'midi' && format.value === 'hmpscore' ? 'Turns the notes into sheet music you can edit in the score editor. Very long songs are cut after 5000 measures. Effects are not included.'
            : saveMode.value === 'original' && source.kind === 'midi' && format.value === 'wav' ? 'Renders source MIDI with the selected SF2 and sample rate, without playback automation. Streaming requires SF2 and singing disabled.'
            : saveMode.value === 'effects' && source.kind === 'midi' && format.value === 'mid' ? 'Exports global speed, pitch, chorus and reverb as MIDI events. Listening volume is not exported.'
            : saveMode.value === 'effects' && source.kind === 'midi' && format.value === 'wav' ? 'Renders the MIDI with your Play settings (speed, pitch, volume, balance, noise reduction, EQ, chorus, reverb and compressor, including their graphs) to PCM WAV (RF64 above the RIFF limit); requires disk-backed temporary MIDI storage when curves are present.'
            : saveMode.value === 'effects' && ['audio','video'].includes(source.kind) ? 'Encodes playback and graphic effects to disk. Chorus, reverb, EQ, noise and compressor use FFmpeg approximations of the listening effects. Reverse video uses the source average frame rate and requires scratch disk space.'
            : source.kind !== 'sheet' && saveMode.value === 'original' && !converted ? 'Copies source bytes; playback and graphic effects are not included.'
            : converted && source.kind === 'cad' && ['svg', 'pdf'].includes(format.value) ? 'Converts the whole drawing from the DXF file, streamed. Layers that are off or frozen are skipped. Binary DXF and DWG are not supported.'
            : converted && source.kind === 'cad' ? 'Exports the current CAD viewport.'
            : converted && source.kind === 'image' ? 'Converts the picture. TIFF and PDF keep every page; large pictures stream to disk. WebP and JPG may be downscaled.'
            : source.kind === 'sheet' ? 'Saves the current sheet with your edits applied. Formulas are saved as their results; formatting is not kept. Original file is not changed.'
            : converted && source.kind === 'document' && ['txt', 'csv'].includes(format.value) ? 'Writes plain text (TXT), or the first sheet as CSV. Pictures, layout and formulas are not kept. Choose PDF to keep the layout.'
            : converted && ['hwp', 'hwpx'].includes(hmpExtOf(source.file)) ? 'Exports all pages using the rHWP renderer as raster PDF.'
            : '';
        const avNote = globalThis.HMPConvertAV?.note(source.kind, format.value, source.file.size, converted);
        if (avNote) message.textContent = saveMode.value === 'effects' && message.textContent ? message.textContent + ' ' + avNote : avNote;
    }

    $('file-save-as').onclick = async () => {
        for (const menu of document.querySelectorAll('details.menu')) menu.open = false;
        if (hmpSettling) return; // a second click while the picture size settles
        hmpSettling = true;
        try { await hmpSettleVideoKind(); } finally { hmpSettling = false; }
        if (globalThis.hmpScoreEdit?.isOpen()) { globalThis.hmpScoreEdit.saveAs(); return; } // score editor open: save the score itself
        source = currentSource();
        if (!source) {
            status('Open a media file before using Save As.');
            return;
        }
        const originalExt = hmpExtOf(source.file);
        const ext = source.kind === 'midi' ? 'mid' : source.kind === 'sheet' ? 'csv' : originalExt;
        const nameExt = source.kind === 'docedit' ? hmpRawExt(source.file) : originalExt;
        filename.value = nameExt ? source.file.name.slice(0, -(nameExt.length + 1)) : source.file.name;
        format.replaceChildren(...[...new Set([ext, ...(globalThis.HMPConvertSaveAs?.formatsFor?.(source.kind, originalExt, formats[source.kind]) ?? formats[source.kind])].filter(Boolean))].map(value =>
            new Option(globalThis.HMPConvertAV?.label(source.kind, value) ?? value.toUpperCase(), value)));
        if (source.kind === 'midi') format.append(new Option('HMP score (.hmpscore)', 'hmpscore'));
        if (source.kind === 'docedit') {
            const raw = hmpRawExt(source.file);
            format.replaceChildren(...source.visual.docEdit.formats().map(f => f.value === '__same__' ? new Option('Save as ' + raw.toUpperCase(), raw) : new Option(f.label, f.value)));
        }
        if (source.kind === 'exe') format.replaceChildren(...(source.visual?.container?.querySelector?.('.hxe')?.__hmpExe?.sum?.().format === 'JAVA' ? [new Option('Save as text listing (.txt)', 'jlst')] : source.visual?.container?.querySelector?.('.hxe')?.__hmpExe?.sum?.().format === 'PYC' ? [new Option('Save as text listing (.txt)', 'dis')] : (source.visual?.container?.querySelector?.('.hxe')?.__hmpExe?.sum?.().format === 'WASM' ? [new Option('Save as text listing (.wat)', 'wat')] : [new Option('Save as text listing (.asm)', 'asm')])), new Option('Save hex dump (.txt)', 'txt'));
        saveMode.value = ['audio','video'].includes(source.kind) && (player.signedSpeed!==1||player.pitch!==0||player.mediaChorus||player.mediaReverb||player.mediaNoise||player.mediaBalance||player.mediaCompressor||player.mediaEQ?.some(p=>p.db!==0)||source.kind==='video'&&(Object.entries(colorDefaults).some(([k,v])=>Number($('video-'+k).value)!==v)||Number($('video-rotation')?.value??0)!==0||Number($('video-scale-x')?.value??100)!==100||Number($('video-scale-y')?.value??100)!==100)) || source.kind === 'midi' && player.signedSpeed!==0 && globalThis.HMPMidiAutomation && (Object.values(midiCurves(source.file)).some(a=>a.length) || !hmpReverse() && !$('vocal-enabled').checked && !!synth.font?.rawBuffer && !!midiFxPlan(source.file, +$('rate').value)) || source.kind === 'image' && Object.entries(globalThis.HMPImageFx||{}).some(([k,v])=>v!==({gamma:1,hue:0}[k]??100)) ? 'effects' : 'original';
        if (['audio', 'video'].includes(source.kind) && Object.keys(playbackCurves.get(source.file) || {}).length)
            saveMode.value = 'effects';
        updateFormat();
        globalThis.HMPConvertSaveAs?.pcbOpen?.({ file: source.file, kind: source.kind, originalExt });
        dialog.showModal();
        filename.select();
    };
    format.onchange = saveMode.onchange = updateFormat;
    // The MIDI player's sheet engine as a score (rhythm fitting incl. staccato / portato, voices, beams); used by Save As .hmpscore and by the score editor's Import MIDI (globalThis.hmpMidiSheetScore). null = not possible, the caller falls back to the plain importer.
    async function hmpMidiSheetScore(file, midiBytes, o = {}) {
        try {
            const SM = await import(new URL('visual-viewers/score/score-midi-import.mjs?v=64e7e1ec', location.href).href), song = player.song;
            const same = song?.file && (song.file === file || (song.file.name === file.name && song.file.size === file.size));
            let duration = song?.duration, rate = song?.clockRate || 44100;
            if (!same) {   // a file that is not the loaded song (the score editor's Import MIDI): measure its length from the tempo map
                const pm = SM.parseMidi(midiBytes), tempi = pm.tracks.flatMap(t => t.filter(e => e.meta === 0x51 && e.data.length >= 3).map(e => ({ tick: e.tick, us: e.data[0] << 16 | e.data[1] << 8 | e.data[2] }))).sort((x, y) => x.tick - y.tick);
                const end = Math.max(0, ...pm.tracks.map(t => t.length ? t[t.length - 1].tick : 0)); let sec = 0, last = 0, us = 500000;
                for (const t of tempi) { if (t.tick >= end) break; sec += (t.tick - last) * us / 1e6 / pm.div; last = t.tick; us = t.us; }
                duration = sec + (end - last) * us / 1e6 / pm.div;
            }
            const wasm = await (await embeddedFetch('wasm/core.wasm')).arrayBuffer(), client = new mev_client_js_1.MevClient(makeWorker('sheet-worker.js'));
            try {
                o.signal?.addEventListener('abort', () => client.close(), { once: true });
                const { notationThreshold, groups, clefMode } = readScoreOptions();
                const { result } = await client.request('prepare', { file, wasm, rate, duration, scoreOptions: { notationThreshold, groups, clefMode, exportScore: true } }, p => o.onProgress?.(p));
                if (result.exportScore && !result.exportScore.dense) return SM.sheetToScore(result.exportScore, midiBytes, file.name, { maxMeasures: 5000 });
            } finally { client.close(); }
        } catch (e) { o.signal?.throwIfAborted(); }
        return null;
    }
    globalThis.hmpMidiSheetScore = (file, bytes, o = {}) => { o.signal?.throwIfAborted(); return file.size > 8 * 1048576 ? null : hmpMidiSheetScore(file, bytes || new Uint8Array(0), o); };
    globalThis.hmpMidiSheetScore.maxBytes = 8 * 1048576;   // above this the score editor says so and uses its plain importer
    function cancel() {
        if (job) job.abort();
        else dialog.close();
    }
    $('save-as-cancel').onclick = cancel;
    dialog.oncancel = event => {
        if (!job) return;
        event.preventDefault();
        cancel();
    };
    form.onsubmit = async event => {
        event.preventDefault();
        if (job) return;
        const ext = format.value === 'jlst' || format.value === 'dis' ? 'txt' : format.value;
        let base = filename.value.trim();
        if (base.toLowerCase().endsWith('.' + ext)) base = base.slice(0, -(ext.length + 1));
        // A rebuilt file gets its new extension (HWP -> HWPX, DOC -> DOCX ...): a typed old extension is replaced, not stacked.
        { const oldExt = source?.kind === 'docedit' ? hmpRawExt(source.file) : ''; if (oldExt && oldExt !== ext && base.toLowerCase().endsWith('.' + oldExt)) base = base.slice(0, -(oldExt.length + 1)); }
        if (!base || /[<>:"/\\|?*\u0000-\u001f]/.test(base) || /[. ]$/.test(base) ||
            /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(base) || !/^[a-z0-9][a-z0-9_-]*$/i.test(ext)) {
            message.textContent = 'Enter a valid file name.';
            return;
        }
        const controller = job = new AbortController(), { signal } = controller;
        const settings={effects:saveMode.value==='effects',imageFx:{...globalThis.HMPImageFx}};
        filename.disabled = format.disabled = saveMode.disabled = submit.disabled = true;
        const matches = () => currentSource()?.file === source.file && source.generation === mediaGeneration;
        const outputName = base + '.' + ext;
        let blob, browserDownload = false;
        try {
            if (source.kind==='midi' && (settings.effects || ext==='wav')) {
                settings.curves=settings.effects?midiCurves(source.file,ext!=='wav'):{speed:[],pitch:[],chorus:[],reverb:[]}; settings.reverse=settings.effects&&hmpReverse();
                settings.fx=settings.effects&&ext==='wav'?midiFxPlan(source.file,+$('rate').value):null;
                settings.rate=+$('rate').value;settings.channels=+$('wavchannels').value;
                settings.gain=synth.master.gain.value*hmpSongGainOf(original);settings.limited=hmpSongLimited(original);
                settings.vocal=$('vocal-enabled').checked;settings.font=synth.font;
                settings.synthesis={options:structuredClone(synth.options),tuning:synth.tuning,reference:synth.reference,autoTuning:synth.autoTuning,mirror:synth.mirror};
                settings.streamWav=ext==='wav'&&(settings.effects||(!settings.vocal&&!!settings.font?.rawBuffer));
                if(!settings.effects&&settings.streamWav){settings.gain=1;settings.limited=false;settings.synthesis={options:Array.from({length:16},()=>extras_js_1.channelDefaults()),tuning:'equal',reference:440,autoTuning:false,mirror:false};}
                settings.mixerChanged=synth.options.some(o=>JSON.stringify(o)!==JSON.stringify(extras_js_1.channelDefaults())) || synth.mirror || synth.tuning!=='equal' || synth.reference!==440 || synth.autoTuning;
            }
            if (settings.effects && ['audio','video'].includes(source.kind)) {
                settings.mediaFx=mediaFxSnapshot(source.file);
            }
            if (!matches()) throw Error('The open file changed. Reopen Save As for the current file.');
            const convertsAv = (['audio', 'video'].includes(source.kind) && (settings.effects || ext !== hmpExtOf(source.file))) || (source.kind==='midi' && (settings.streamWav || settings.effects && ['mid','midi','wav'].includes(ext)));
            if (source.kind === 'docedit') {
                const de = source.visual?.docEdit;
                if (!de) throw Error('The open file changed. Reopen Save As for the current file.');
                let dest = null, stream = null;
                if (typeof globalThis.showSaveFilePicker === 'function') {
                    try { dest = await globalThis.showSaveFilePicker({ suggestedName: outputName, excludeAcceptAllOption: true, types: [{ accept: { 'application/octet-stream': ['.' + ext] } }] }); }
                    catch (e) { if (e.name === 'AbortError') throw e; }
                }
                const parts = [];
                const pwHost = $('save-as-pw'); let pwText = (await import('./visual-viewers/password/save-password.mjs?v=5e2eb4bd')).value(pwHost);
                if (dest && !pwText) stream = await dest.createWritable();
                try {
                    await de.exportTo({ format: ext === 'txt' && hmpRawExt(source.file) !== 'txt' || ext === 'txt' && de.mode !== 'text' ? 'txt' : ext === 'hwp' ? 'hwp' : 'same', signal, onProgress: p => { message.textContent = 'Saving… ' + p + '%'; }, onChunk: async u => { signal.throwIfAborted(); if (stream) await stream.write(u); else parts.push(u); } });
                    signal.throwIfAborted();
                    if (stream) { await stream.close(); stream = null; de.markSaved(); source.visual?.onSavedAs?.(dest); dialog.close(); status('Saved: ' + dest.name); return; }
                } finally { if (stream) await stream.abort().catch(() => {}); }
                blob = new Blob(parts, { type: 'application/octet-stream' });
                if (pwText) { message.textContent = 'Protecting the file with your password…'; try { blob = await (await import('./visual-viewers/password/save-password.mjs?v=5e2eb4bd')).encryptBlob(blob, ext, pwText, { onProgress: p => { message.textContent = 'Protecting… ' + Math.round(p * 100) + '%'; } }); } finally { pwText = ''; (await import('./visual-viewers/password/save-password.mjs?v=5e2eb4bd')).clear(pwHost); } }
                if (dest) { const w = await dest.createWritable(); try { await w.write(blob); await w.close(); } catch (e) { await w.abort().catch(() => {}); throw e; } de.markSaved(); source.visual?.onSavedAs?.(dest); dialog.close(); status('Saved: ' + dest.name); return; }
                hmpDownloadBlob(blob, outputName); browserDownload = true;
                de.markSaved(); dialog.close(); status('Download requested: ' + outputName);
                return;
            }
            if (source.kind === 'exe') {
                const exe = source.visual?.container?.querySelector?.('.hxe')?.__hmpExe;
                if (!exe) throw Error('The open file changed. Reopen Save As for the current file.');
                if (format.value === 'txt') { await exe.saveHex(null, outputName); dialog.close(); status('Hex dump requested: ' + outputName); return; }
                const est = await exe.ask('sizeEstimate');
                if (est.estimate > 100 * 1048576 && !source.bigOk) { source.bigOk = true; message.textContent = 'This listing may be about ' + Math.round(est.estimate / 1048576) + ' MB. Press Save again to continue, or Cancel.'; return; }
                let dest = null, stream = null;
                if (typeof globalThis.showSaveFilePicker === 'function') {
                    try { dest = await globalThis.showSaveFilePicker({ suggestedName: outputName, excludeAcceptAllOption: true, types: [{ accept: { 'text/plain': ['.' + ext] } }] }); }
                    catch (e) { if (e.name === 'AbortError') throw e; }
                }
                const parts = []; if (dest) stream = await dest.createWritable();
                const enc = new TextEncoder(); let pending = Promise.resolve();
                const onAbort = () => exe.cancel(); signal.addEventListener('abort', onAbort);
                try {
                    let total = 0, tooBig = false; const r = await exe.listing(t => { const u = enc.encode(t); total += u.length; if (!stream && total > 256 * 1048576 && !tooBig) { tooBig = true; exe.cancel(); } if (!tooBig) pending = pending.then(() => stream ? stream.write(u) : parts.push(u)); }, (pct, name) => { message.textContent = 'Saving ' + (name || 'listing') + '… ' + Math.round(pct * 100) + '%'; });
                    await pending; signal.throwIfAborted();
                    if (tooBig) { const er = Error('This listing is too big to save in this browser. Save one section at a time, or use a browser that can write large files to disk.'); er.hmpFriendly = true; throw er; }
                    if (r.cancelled) throw new DOMException('Cancelled', 'AbortError');
                    if (stream) { await stream.close(); stream = null; dialog.close(); status('Saved: ' + dest.name); return; }
                } finally { signal.removeEventListener('abort', onAbort); if (stream) await stream.abort().catch(() => {}); }
                blob = new Blob(parts, { type: 'text/plain' });
                hmpDownloadBlob(blob, outputName); browserDownload = true;
                dialog.close(); status('Download requested: ' + outputName);
                return;
            }
            if (source.kind === 'midi' && ext === 'hmpscore') {
                let dest = null;
                if (typeof globalThis.showSaveFilePicker === 'function') {
                    try { dest = await globalThis.showSaveFilePicker({ suggestedName: outputName, excludeAcceptAllOption: true, types: [{ accept: { 'application/octet-stream': ['.hmpscore'] } }] }); }
                    catch (e) { if (e.name === 'AbortError') throw e; }
                }
                if (source.file.size > 8 * 1048576) { const er = Error('This MIDI file is too big to turn into sheet music (the limit is 8 MB). You can still save it as MID or WAV.'); er.hmpFriendly = true; throw er; }
                message.textContent = 'Turning the notes into sheet music…';
                const SM = await import(new URL('visual-viewers/score/score-midi-import.mjs?v=64e7e1ec', location.href).href), MM = await import(new URL('visual-viewers/score/score-model.mjs?v=ea6c3712', location.href).href);
                let sc = null;
                const midiBytes = new Uint8Array(await source.file.arrayBuffer());
                // First choice: exactly the sheet music the Sheet view shows (same rhythm fitting, voices, beams and stem directions).
                sc = await hmpMidiSheetScore(source.file, midiBytes, { signal, onProgress: p => { message.textContent = 'Turning the notes into sheet music… ' + Math.round((p.progress || 0) * 100) + '%'; } });
                if (!sc) try { sc = SM.midiToScore(midiBytes, source.file.name, { maxMeasures: 5000 }); }
                catch (e) { const er = Error(e?.empty ? 'This MIDI file has no notes to turn into sheet music.' : 'This MIDI file could not be turned into sheet music. Try saving it as MID or WAV instead.'); er.hmpFriendly = true; throw er; }
                signal.throwIfAborted(); if (!matches()) throw Error('The open file changed during export.');
                const parts = [MM.lineOf(sc.hdr) + '\n', ...sc.staves.map(x => MM.lineOf(x) + '\n')]; for (const m of sc.measures) parts.push(MM.lineOf(m) + '\n');
                const out = new Blob(parts, { type: 'application/octet-stream' }), note = (sc.note || '').replace('were imported', 'were converted');
                if (dest) { const w = await dest.createWritable(); try { await w.write(out); await w.close(); } catch (e) { await w.abort().catch(() => {}); throw e; } dialog.close(); status('Saved: ' + dest.name + (note ? ' · ' + note : '')); return; }
                hmpDownloadBlob(out, outputName); browserDownload = true;
                dialog.close(); status('Download requested: ' + outputName + (note ? ' · ' + note : ''));
                return;
            }
            if (source.kind === 'sheet') {
                const grid = source.visual?.container?.querySelector?.('.hsg')?.hmpSheet;
                if (!grid) throw Error('The open file changed. Reopen Save As for the current file.');
                const bom = ext === 'csv' && !!$('save-as-bom').checked;
                let dest = null, stream = null;
                if (typeof globalThis.showSaveFilePicker === 'function') {
                    try { dest = await globalThis.showSaveFilePicker({ suggestedName: outputName, excludeAcceptAllOption: true, types: [{ accept: { 'application/octet-stream': ['.' + ext] } }] }); }
                    catch (e) { if (e.name === 'AbortError') throw e; }
                }
                const parts = [];
                if (dest) stream = await dest.createWritable();
                try {
                    await grid.exportTo({ format: ext, bom, onProgress: p => { message.textContent = 'Saving… ' + p + '%'; }, onChunk: async u => { signal.throwIfAborted(); if (stream) await stream.write(u); else parts.push(u); } });
                    signal.throwIfAborted();
                    if (stream) { await stream.close(); stream = null; dialog.close(); status('Saved: ' + dest.name); return; }
                } finally { if (stream) await stream.abort().catch(() => {}); }
                blob = new Blob(parts, { type: 'application/octet-stream' });
                hmpDownloadBlob(blob, outputName); browserDownload = true;
                dialog.close(); status('Download requested: ' + outputName);
                return;
            }
            {
                const pm = globalThis.HMPConvertSaveAs?.handlesPcb?.(source.kind, ext, hmpExtOf(source.file));
                if (pm) {
                    let dest = null;
                    if (typeof globalThis.showSaveFilePicker === 'function') {
                        try { dest = await globalThis.showSaveFilePicker({ suggestedName: outputName, excludeAcceptAllOption: true, types: [{ accept: { 'application/octet-stream': ['.' + ext] } }] }); }
                        catch (e) { if (e.name !== 'SecurityError') throw e; }
                    }
                    message.textContent = 'Converting…';
                    const r = await HMPConvertSaveAs.pcbRun({ mode: pm, file: source.file, ext, outName: outputName, signal, progress: p => { message.textContent = 'Converting… ' + p + '%'; }, check: () => { if (!matches()) throw Error('The open file changed during export.'); }, openWritable: dest ? () => dest.createWritable() : null });
                    if (r.blob) {
                        hmpDownloadBlob(r.blob, outputName); browserDownload = true;
                    }
                    dialog.close(); status((dest ? 'Saved: ' + dest.name : 'Download requested: ' + outputName) + (r.notes.length ? ' · ' + r.notes.join(' ') : ''));
                    return;
                }
            }
            let destination;
            if ((convertsAv || source.file.size > 32*1024*1024 || (source.kind==='image' && (settings.effects || globalThis.HMPConvertSaveAs?.handlesImage?.(ext, hmpExtOf(source.file), false)) || source.kind==='cad' && globalThis.HMPConvertSaveAs?.handlesCad?.(ext, hmpExtOf(source.file)) || source.kind==='document' && globalThis.HMPConvertSaveAs?.handlesDoc?.(ext, hmpExtOf(source.file)))) && typeof globalThis.showSaveFilePicker === 'function') {
                // Call the picker before the first asynchronous step consumes activation.
                try {
                    destination = await globalThis.showSaveFilePicker({
                        suggestedName: outputName, excludeAcceptAllOption: true,
                        types: [{ accept: { 'application/octet-stream': ['.' + ext] } }],
                    });
                } catch (e) {
                    if (e.name !== 'SecurityError') throw e;
                }
                if (destination && !destination.name.toLowerCase().endsWith('.' + ext))
                    throw Error('Select a destination ending in .' + ext + '.');
            }
            signal.throwIfAborted();
            if (!matches()) throw Error('The open file changed during export.');
            message.textContent = 'Preparing .' + ext + '…';
            if (destination && settings.effects && source.kind==='midi' && ['mid','midi'].includes(ext) && Object.values(settings.curves).some(a=>a.length)) {
                if (settings.reverse || settings.mixerChanged) throw Error('Reset reverse, channel mixer and tuning before MIDI automation export.');
                let stream=await destination.createWritable();
                try {
                    await HMPMidiAutomation.exportMidi(source.file,settings.curves,signal,stream,text=>{message.textContent=text});
                    signal.throwIfAborted();if(!matches())throw Error('The open file changed during export.');
                    await stream.close();stream=null;dialog.close();status('Saved: '+destination.name);return;
                } finally {if(stream)await stream.abort().catch(()=>{});}
            }
            if(destination && settings.streamWav && source.kind==='midi' && ext==='wav') {
                let stream=await destination.createWritable();
                try {
                    await writeAutomatedMidiWav(source,settings,signal,stream);
                    signal.throwIfAborted();if(!matches())throw Error('The open file changed during export.');
                    await stream.close();stream=null;dialog.close();status('Saved: '+destination.name);return;
                } finally {if(stream)await stream.abort().catch(()=>{});}
            }
            if (destination && source.kind === 'image' && globalThis.HMPConvertSaveAs?.handlesImage?.(ext, hmpExtOf(source.file), settings.effects)) {
                const result = await HMPConvertSaveAs.writeTo({ file: source.file, ext, settings, signal, progress: p => { message.textContent = 'Converting… ' + p + '%'; }, check: () => { if (!matches()) throw Error('The open file changed during export.'); }, openWritable: () => destination.createWritable() });
                dialog.close(); status('Saved: ' + destination.name + (result.notes.length ? ' · ' + result.notes.join(' ') : ''));
                return;
            }
            if (destination && source.kind === 'document' && globalThis.HMPConvertSaveAs?.handlesDoc?.(ext, hmpExtOf(source.file))) {
                const result = await HMPConvertSaveAs.docWriteTo({ file: source.file, ext, originalExt: hmpExtOf(source.file), signal, progress: p => { message.textContent = 'Converting… ' + p + '%'; }, check: () => { if (!matches()) throw Error('The open file changed during export.'); }, openWritable: () => destination.createWritable() });
                dialog.close(); status('Saved: ' + destination.name + (result.notes.length ? ' · ' + result.notes.join(' ') : ''));
                return;
            }
            if (destination && source.kind === 'cad' && globalThis.HMPConvertSaveAs?.handlesCad?.(ext, hmpExtOf(source.file))) {
                const result = await HMPConvertSaveAs.cadWriteTo({ file: source.file, ext, signal, progress: p => { message.textContent = 'Converting… ' + p + '%'; }, check: () => { if (!matches()) throw Error('The open file changed during export.'); }, openWritable: () => destination.createWritable() });
                dialog.close(); status('Saved: ' + destination.name + (result.notes.length ? ' · ' + result.notes.join(' ') : ''));
                return;
            }
            // Do not stage another copy of a huge PNG when a writable destination exists.
            const raster = source.kind==='image' && ext==='png' && source.visual?.container.querySelector('img, canvas')?.hmpSaveAsRaster;
            if (destination && raster && (settings.effects || hmpExtOf(source.file)!=='png')) {
                let stream=await destination.createWritable();
                const verify=()=>{if(!matches())throw Error('The open file changed during export.');};
                try {
                    await writeRasterPNG(raster,settings.effects ? settings.imageFx : {brightness:100,contrast:100,saturation:100,gamma:1,hue:0},signal,stream,verify);
                    verify();signal.throwIfAborted();await stream.close();stream=null;dialog.close();status('Saved: '+destination.name);return;
                } finally {if(stream)await stream.abort().catch(()=>{});}
            }
            blob = await exportFile(source, ext, signal, settings);
            signal.throwIfAborted();
            if (!matches()) throw Error('The open file changed during export.');
            if (!blob?.size) throw Error('Export produced no data.');
            if (destination) {
                message.textContent = 'Writing ' + destination.name + '…';
                const writable = await destination.createWritable();
                await blob.stream().pipeTo(writable, { signal });
                dialog.close();
                status('Saved: ' + destination.name);
            } else {
                hmpDownloadBlob(new Blob([blob], { type: 'application/octet-stream' }), outputName);
                browserDownload = true;
                dialog.close();
                status('Download requested: ' + outputName + (blob.hmpNotes?.length ? ' · ' + blob.hmpNotes.join(' ') : ''));
            }
        } catch (e) {
            if (signal.aborted || e.name === 'AbortError') { message.textContent = ''; dialog.close(); status('Export cancelled.'); }
            else { console.warn('[HMP] Save As failed', e); message.textContent = 'Save As failed: ' + (e?.hmpFriendly ? e.message : 'please try again, or choose another format.'); }
        } finally {
            const cleanup = blob && diskOutputs.get(blob);
            if (!browserDownload) await cleanup?.();
            job = null;
            filename.disabled = format.disabled = saveMode.disabled = submit.disabled = false;
        }
    };
}

},"./singing.js":globalThis.__hmpModules["./singing.js"],"./midi-cursor.js":globalThis.__hmpModules["./midi-cursor.js"],"./wasm-engine.js":function(module,exports,require){
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.engine = engine;
async function engine(bytes) { let x; const imports = { math: { pow: Math.pow, sin: Math.sin, log10: Math.log10 }, env: { memset: (p, v, n) => { new Uint8Array(x.memory.buffer, p, n).fill(v); return p; } } }; x = (await WebAssembly.instantiate(bytes, imports)).instance.exports; let end = x.heap_base(); return { x, alloc(n) { const p = Math.ceil(end / 8) * 8; end = p + n; const missing = end - x.memory.buffer.byteLength; if (missing > 0)
        x.memory.grow(Math.ceil(missing / 65536)); return p; }, f64(p, n) { return new Float64Array(x.memory.buffer, p, n); }, u32(p, n) { return new Uint32Array(x.memory.buffer, p, n); }, u8(p, n) { return new Uint8Array(x.memory.buffer, p, n); } }; }

},"./score-pdf.js":globalThis.__hmpModules["./score-pdf.js"],"./metadata.js":globalThis.__hmpModules["./metadata.js"],"./eq-editor.js":function(module,exports,require){
"use strict";
// The editor and the EQ maths are shared with the audio editors: hmp-eq-math.js + hmp-eq-editor.js (loaded before this bundle).
Object.defineProperty(exports, "__esModule", { value: true });
exports.EQEditor = globalThis.HmpEqEditor.EQEditor;

},"./media-eq.js":function(module,exports,require){
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
Object.assign(exports, globalThis.HmpEqMath);

},"./mev-cache.js":function(module,exports,require){
 "use strict";
 exports.MEV_CLOCK=22050;
 const {MevClient}=require('./mev-client.js');const cache=new WeakMap();
 exports.primePackedMev=(song,packed)=>{if(cache.has(song))throw Error('MEV already initialized');if(!packed||packed.rate!==22050||packed.ver!==2)throw Error('Invalid canonical MEV');cache.set(song,{promise:Promise.resolve(packed)});};
 exports.getPackedMev=async(song,wasm,progress=()=>{})=>{
    let entry=cache.get(song);
    if(!entry){
       const client=new MevClient(makeWorker('large-midi-worker.js'));
       entry={client};cache.set(song,entry);
       entry.promise=client.request('pack',{file:song.file,wasm,rate:22050},p=>progress(p.progress)).then(({packed})=>{if(!packed||packed.rate!==22050||packed.ver!==2)throw Error('Invalid canonical MEV');return packed;}).finally(()=>{client.close();entry.client=null;});
    }
    const packed=await entry.promise;progress(1);return packed;
 };
 exports.cancelPackedMev=()=>{};
 exports.releasePackedMev=song=>{if(song){cache.get(song)?.client?.close();cache.delete(song);}};
},"./mev-client.js":function(module,exports,require){
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.MevClient = void 0;
class MevClient {
    constructor(worker = makeWorker("mev-worker.js")) { this.worker = worker; this.id = 0; this.pending = new Map(); worker.onmessage = ({ data }) => { const p = this.pending.get(data.id); if (!p)
        return; if (data.progress !== undefined) {
        p.progress?.(data);
        return;
    } this.pending.delete(data.id); data.error ? p.reject(Object.assign(Error(data.error), { workerMessage: data.message })) : p.resolve(data); }; worker.onerror = e => this.close(Error(e.message || 'MEV worker failed')); }
    request(type, fields, progress, transfer = []) { return new Promise((resolve, reject) => { if (this.closed) { reject(Error('MEV worker closed')); return; } const id = ++this.id; this.pending.set(id, { resolve, reject, progress }); try {
        this.worker.postMessage({ id, type, ...fields }, transfer);
    }
    catch (e) {
        this.pending.delete(id);
        reject(e);
    } }); }
    async window(start, end) { return this.request('range', { start, end }); }
    async range(start, end) { return (await this.request('range', { start, end })).events; }
    close(error = Error('MEV worker closed')) { this.closed = true; this.worker.terminate(); for (const p of this.pending.values())
        p.reject(error); this.pending.clear(); }
}
exports.MevClient = MevClient;

},"./sheet-view.js":function(module,exports,require){
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.SheetView = void 0;
const mev_client_js_1 = require("./mev-client.js");
const score_pages_js_1 = require("./score-pages.js");
const sheet_zoom_js_1 = require("./sheet-zoom.js");
// Rows of the Sheet view. Every source staff is its own image (see renderPage): its `above`/`below` are the real drawn extent around the staff's top line, so a row is
// as tall as the tallest layer in it, rows are stacked one under the other (they can never overlap) and nothing is cropped.
// ext[i] = {above,below}: maximum over the pages shown (see scoreLayerExtents).
function scoreLayerExtents(ext,pages,defs){let changed=false;for(const pg of pages||[])for(const l of pg?.layers||[]){const e=ext[l.i]||(ext[l.i]={above:44,below:84});if(l.above>e.above){e.above=l.above;changed=true;}if(l.below>e.below){e.below=l.below;changed=true;}}return changed;}
function hmpHairline(x,scale,dpr=1){const w=Math.max(1,Math.round(scale*dpr));return {left:(Math.round(x*scale*dpr)-(w>>1))/dpr,width:w/dpr};}   // a vertical line at page x, at least one device pixel wide and on whole device pixels: a div narrower than one device pixel is not painted at all when both its edges round to the same pixel (about half of the sheet's bar lines vanished at 50-60% zoom)
function scoreLayerPlan(defs,ext,opts={}){const band=26,groups=new Map();for(let i=0;i<defs.length;i++){const d=defs[i],group=Number(opts.groups?.[d.ch]??(d.ch===9?10:1));let g=groups.get(group);if(!g)groups.set(group,g={treble:[],bass:[],perc:[]});g[d.clef].push(i);}const rows=[];let y=83+(opts.chords===false?0:band);for(const [group,g] of [...groups].sort((a,b)=>a[0]-b[0])){if(g.treble.length&&g.bass.length&&g.perc.length)g.treble.push(...g.perc.splice(0));for(const clef of ['treble','bass','perc']){const ids=g[clef];if(!ids.length)continue;const layers=ids.map(i=>{const e=ext[i]||{above:44,below:84};return {i,above:e.above,below:e.below};});const above=Math.max(...layers.map(l=>l.above)),below=Math.max(...layers.map(l=>l.below));rows.push({group,clef,anchor:y+above,layers:layers.map(l=>({...l,dest:y+above-l.above}))});y+=above+below;}}return {header:83+(opts.chords===false?0:band),headerStart:opts.chords===false?band:0,rows,height:Math.max(150,y+18)};}
exports.scoreLayerPlan=scoreLayerPlan;
// Staff set + each staff's pitch range (the range decides where marks sit): a chunk engraved from a narrower provisional range is NOT interchangeable with the final layout.
function winLayoutSig(defs,ranges){return (defs||[]).map((d,i)=>{const r=ranges?.[i];let lo=-1,hi=-1,n=0;if(r)for(let k=0;k<r.length;k++)if(r[k]){if(lo<0)lo=k;hi=k;n++;}return [d.staffId,d.clef,d.group,(d.tracks||[]).join(','),lo,hi,n].join('/');}).join('|');}
// Two staff layouts (early pre-scan / index pass) are the same when defs, ranges, the track->staff mapping and the pitch splits are equal (Map order is irrelevant).
function winSameStaves(a,b){if(!a||!b)return false;const m=x=>JSON.stringify([...(x||[])].sort((p,q)=>p[0]-q[0]));return JSON.stringify(a.defs)===JSON.stringify(b.defs)&&JSON.stringify((a.ranges||[]).map(r=>Array.from(r)))===JSON.stringify((b.ranges||[]).map(r=>Array.from(r)))&&m(a.mapping)===m(b.mapping)&&m(a.pitchSplit)===m(b.pitchSplit);}
// Blob URLs of one engraved page: the header image and every staff image.
function sheetPageUrls(pg,sink){const {image,layers,...rest}=pg,url=URL.createObjectURL(image);sink.push(url);return {...rest,url,layers:(layers||[]).map(l=>{const u=URL.createObjectURL(l.image);sink.push(u);return {i:l.i,above:l.above,below:l.below,url:u};})};}
// Both copies are patched at build time; the worker string is the single
// source passed to the preparation, page-rendering and export workers.
function hmpScoreWorkerSource() { return hmpWorkerSource("sheet-worker.js"); }
class SheetView {
    constructor(root) { this.root = root; this.generation = 0; this.current = -1; this.pages = null; this.zoom = 1; this.time = 0; root.addEventListener('wheel', e => { if (!this.pages?.length || !root.clientWidth || e.shiftKey || !e.deltaY)
        return; e.preventDefault(); const delta = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? root.clientHeight : 1); this.zoom = (0, sheet_zoom_js_1.wheelZoom)(this.zoom, delta); this.update(this.song, this.time); }, { passive: false }); }
    close() { this.generation++; this.winClose(); this.client?.close(); this.client = null; this.part = null; this.gauge = null; this.phNodes = null; this.song = null; this.task = null; this.pages = null; this.sourcePages=null;this.sourceLayout=null;this.layerPlan=null;this.counts = null; this.timeline = null; this.wrap = null; this.head = null; this.windowKey = null; this.current = -1; for (const p of this.images || [])
        URL.revokeObjectURL(p); this.images = []; this.root.replaceChildren(); }
    get pending() { return !!this.task; }
    // ---- Early playback: rendered pages are shown (and follow the cursor) while the rest of the score is still rendering ----
    // One call per progress message of the sheet worker; p.page (optional) is a finished page with its snapshot of the timeline/note counts.
    note(p) { const g = this.gauge, q = this.part, now = performance.now(); if (g && p.progress >= g.p) { g.p = p.progress; g.t = now; if (!g.t2 && g.p >= .18 - 1e-9) g.t2 = now; }
        const m = p.page; if (q && m) {
            if (m.defs) { q.defs = m.defs; q.layout = m.layout; }
            const pg = sheetPageUrls(m.page, this.images); m.page = pg;
            m.tl.data.forEach((e, i) => { q.tl[m.tl.from + i] = e; }); pg.tlEnd = m.tl.from + m.tl.data.length;
            { const K = q.cntK, d = m.cnt.data, f0 = m.cnt.from; if (K === 1) { if (f0 < q.cnt.length) q.cnt.set(d.subarray(0, q.cnt.length - f0), f0); } else for (let i = 0; i < d.length; i++) { const j = Math.floor((f0 + i) / K); if (j < q.cnt.length) q.cnt[j] = d[i]; } } pg.cntEnd = Math.min(q.cntFrames, m.cnt.from + m.cnt.data.length);
            pg.qp = m.qp; const n0 = q.n; q.pages[m.index] = pg; while (q.pages[q.n]) q.n++; q.ver++;
            if (g && q.n > n0) { g.d = q.pages[q.n - 1].qp; g.td = now; } // progress that is really rendered: the generator runs up to one page per render worker ahead
        }
        const text = this.phText(); for (const n of this.phNodes || []) if (n.textContent !== text) n.textContent = text; }
    // Estimated seconds until the score is complete: elapsed / progress x (1 - progress), measured on the page rendering phase
    // (progress >= .18; below that is the layout scan). "progress" is the progress of the contiguous prefix of pages that are really
    // rendered (g.d), not the generator's progress, which runs about one page per render worker ahead and would make early estimates too
    // optimistic. Infinity during the warm-up (< 1 s or < 2 % of progress after the phase started, or no page rendered yet).
    renderEta(now = performance.now()) { const g = this.gauge; if (this.pages) return 0; if (!this.task || !g) return Infinity; if (g.p >= 1) return 0;
        if (!g.t2 || !g.d) return Infinity; const dp = g.d - .18, dt = (g.td - g.t2) / 1000; if (dp < .02 || dt < 1) return Infinity;
        return Math.max(0, dt * (1 - g.d) / dp - (now - g.td) / 1000); }
    showPartial() { if (this.part && !this.part.show) { this.part.show = true; this.windowKey = null; } }
    lowPriority(on) { on = !!on; if (this.low === on || !this.client) return; this.low = on; try { this.client.worker.postMessage({ type: 'throttle', low: on }); } catch { } }
    phText() { return this.win ? 'Engraving the score here…' : `Rendering score… ${((this.gauge?.p || 0) * 100).toFixed(1)}%`; }
    partCountAt(time) { const q = this.part; if (!q?.n) return 0; const end = q.pages[q.n - 1].cntEnd; return end ? q.cnt[Math.floor(Math.max(0, Math.min(end - 1, Math.floor(time * 100 + 1e-8))) / q.cntK)] : 0; }
    // Contiguous rendered prefix + 6 virtual pages (never rendered, drawn as placeholders) so that a row may extend past the prefix.
    partialView() { const q = this.part; if (!q || !q.show) return null; if (!q.defs) return q.empty || (q.empty = { pages: [], n: 0, timeline: null, ver: 0 });
        if (!q.ext) q.ext = []; const grew = scoreLayerExtents(q.ext, q.pages.slice(0, q.n), q.defs), key = JSON.stringify(this.scoreOptions); if (q.planKey !== key || grew) { this.defs = q.defs; this.sourceLayout = q.layout; this.layerPlan = scoreLayerPlan(q.defs, q.ext, this.scoreOptions); q.planKey = key; q.view = null; this.windowKey = null; }
        if (!q.view || q.view.ver !== q.ver) { const h = this.layerPlan.height, n = q.n, pages = []; for (let i = 0; i < n; i++) pages.push({ ...q.pages[i], height: h });
            const tl = q.tl.slice(0, n ? q.pages[n - 1].tlEnd : 0); for (let i = 0; i < 6; i++) pages.push({ virtual: true, start: Infinity, end: Infinity, measures: [0, 0, 0, 0], height: h });
            q.view = { ver: q.ver, n, pages, timeline: tl.some((m, i) => m.display !== i) ? tl : null }; }
        return q.view; }
    showPlaceholder() { if (this.windowKey === 'ph') return; const width = this.root.clientWidth, scale = width / score_pages_js_1.WIDTH * Math.max(sheet_zoom_js_1.MIN_ZOOM, Math.min(sheet_zoom_js_1.MAX_ZOOM, this.zoom));
        const box = document.createElement('div'); box.className = 'score-zoom-row score-render-ph'; box.dataset.placeholder = '1';
        box.style.cssText = `position:relative;width:${Math.max(0, width)}px;height:${Math.max(120, (this.layerPlan?.height || 150) * scale)}px;background:#f4f4f4;color:#555;display:flex;align-items:center;justify-content:center;font:16px sans-serif`;
        box.textContent = this.phText(); this.phNodes = [box]; this.root.replaceChildren(box); this.wrap = box; this.head = null; this.windowKey = 'ph'; }
    prepare(song, onProgress = () => { }) { if (!song?.streaming)
        return Promise.resolve(); if (this.song === song) {
        if (this.pages)
            return Promise.resolve();
        if (this.task)
            return this.task;
    } if (hmpSheetWindowed(song)) return this.prepareWindowed(song, onProgress); this.close(); this.song = song; const generation = this.generation; const now0 = performance.now(); this.gauge = { t0: now0, t: now0, t2: 0, p: 0, d: 0, td: 0 }; this.low = false; this.part = { show: false, pages: [], tl: [], ...(() => { const f = Math.ceil((song.duration || 0) * 100) + 2, k = Math.max(1, Math.ceil(f / 1048576)); return { cntFrames: f, cntK: k, cnt: new Float64Array(Math.ceil(f / k) + 1) }; })(), n: 0, ver: 0, defs: null, layout: null }; this.root.textContent = 'Preparing score … 0%'; const task = this.task = (async () => { const wasm = await (await embeddedFetch("wasm/core.wasm")).arrayBuffer(); if (generation !== this.generation)
        throw new DOMException('Cancelled', 'AbortError'); const client = this.client = new mev_client_js_1.MevClient(makeWorker("sheet-worker.js")); try {
        const thr=this.scoreOptions?.notationThreshold??50000, groups=this.scoreOptions?.groups,clefMode=this.scoreOptions?.clefMode;let warm=hmpPrepared.get(song.file)?.score;if(!hmpScoreMatches(warm,thr,groups,clefMode))warm=await hmpScoreGet(song.file);const { result } = hmpScoreMatches(warm,thr,groups,clefMode)?{result:warm.result}:await client.request('prepare', { file: song.file, wasm, rate: song.clockRate || 44100, duration: song.duration, scoreOptions: {chords:true,notationThreshold:thr,groups,clefMode},partial:true,pageWorkerSource:hmpScoreWorkerSource(),renderWorkers:Math.max(1,Math.min(8,(navigator.hardwareConcurrency||2)-1,Math.floor((navigator.deviceMemory||4)*2))) }, p => { if (generation === this.generation) {
            this.note(p); if (!this.part?.show) this.root.textContent = `Preparing score … ${(p.progress * 100).toFixed(1)}% (${p.renderWorkers||1} render workers)`;
            onProgress(p.progress);
        } });
        if (generation !== this.generation)
            throw new DOMException('Cancelled', 'AbortError');
        if(warm?.result!==result)hmpScoreRemember(song.file,thr,result);else if(!hmpPrepared.get(song.file)?.score)hmpKeepHook?.(song.file,'score',warm,hmpScoreBytes(result));this.counts = result.counts;
        this.pages = result.pages.map(p=>({...p}));
        this.timeline = result.timeline;
        this.images = [];
        this.pages = this.pages.map((p, i) => {
            const early = this.part?.pages[i];
            if (early?.url) { this.images.push(early.url); for (const l of early.layers || []) this.images.push(l.url); return { ...p, image: undefined, url: early.url, layers: early.layers }; }
            if (!p.image)
                throw Error("Score page was not rendered");
            const q = sheetPageUrls(p, this.images);
            return q;
        });
        this.part = null;
        this.defs = result.defs;this.sourceLayout=result.sourceLayout;this.sourcePages=this.pages.map(p=>({...p}));this.ext=[];scoreLayerExtents(this.ext,this.sourcePages,this.defs);this.applyOptions(this.scoreOptions,false);
        this.current = -1;
        this.update(song, 0);
        onProgress(1);
    }
    finally {
        client.close();
        if (this.client === client)
            this.client = null;
        if (generation === this.generation && !this.pages) this.part = null;
    } })(); return task.finally(() => { if (this.task === task)
        this.task = null; }); }
    // ---- Windowed score (very long / huge MIDI): O(1) memory ----
    // An index worker walks the bars once without engraving (about 1 s per 16 MB) and keeps one tiny checkpoint per chunk (48 bars = 12 pages).
    // A chunk is engraved on demand from the nearest checkpoint at or before it by its own worker; only the chunk under the playhead and its two neighbours are kept
    // (PNG blobs), the rest is released. A seek therefore costs one chunk, wherever it goes, and needs no whole-file pass. The staff layout (clefs, staves) comes from
    // the index pass; a chunk engraved before it was known uses its own local layout (replaced only if the final layout differs).
    prepareWindowed(song, onProgress = () => { }) {
        if (this.song === song) { if (this.pages) return Promise.resolve(); if (this.task) return this.task; }
        this.close(); this.song = song; const generation = this.generation, now0 = performance.now();
        this.gauge = { t0: now0, t: now0, t2: 0, p: 0, d: 0, td: 0 }; this.low = false; this.part = null;
        const W = this.win = { gen: generation, cps: [], stride: 1, covered: 0, done: false, staves: null, prov: null, provSig: '', early: null, earlyPending: true, chunks: new Map(), job: null, idx: null, wasm: null, failed: 0, retryAt: 0 };
        this.root.textContent = 'Preparing score …';
        const task = this.task = (async () => {
            // Early layout: a fast byte scan (own worker, so the index pass is not delayed) gives the final staff layout almost at once, so no chunk waits for the index pass and none is engraved twice.
            // The index pass verifies it when it ends (winSameStaves); if they ever differ the chunks are replaced.
            const pre = W.pre = new mev_client_js_1.MevClient(makeWorker("sheet-worker.js"));
            const earlyDone = pre.request('prescan', { file: song.file, groups: this.scoreOptions?.groups, clefMode: this.scoreOptions?.clefMode })
                .then(r => { if (generation === this.generation && !W.staves && r.result?.staves) { W.staves = W.early = r.result.staves; } }).catch(() => { })
                .finally(() => { pre.close(); if (W.pre === pre) W.pre = null; if (generation === this.generation) { W.earlyPending = false; this.update(this.song, this.time); } });
            W.wasm = await (await embeddedFetch("wasm/core.wasm")).arrayBuffer();
            if (generation !== this.generation) throw new DOMException('Cancelled', 'AbortError');
            const rate = song.clockRate || 44100, idx = W.idx = new mev_client_js_1.MevClient(makeWorker("sheet-worker.js"));
            idx.request('skim', { file: song.file, wasm: W.wasm, rate, groups: this.scoreOptions?.groups, clefMode: this.scoreOptions?.clefMode }, p => {
                if (generation !== this.generation) return;
                if (p.stride > W.stride) { W.stride = p.stride; W.cps = W.cps.filter(c => (c.bar / 48) % W.stride === 0); }
                for (const c of p.cps || []) if ((c.bar / 48) % W.stride === 0 && (!W.cps.length || c.bar > W.cps.at(-1).bar)) W.cps.push(c);
                W.covered = Math.max(W.covered, p.covered || 0);
            }).then(r => { if (generation !== this.generation) return; W.done = true; const fin = r.result?.staves || null; if (W.early && !winSameStaves(W.early, fin)) { console.warn('Score: the early staff layout differed from the index pass; engraved chunks are replaced.'); for (const c of W.chunks.values()) c.prov = true; W.provSig = 'early'; } W.staves = fin; W.early = null; W.covered = Infinity; this.winStavesKnown(); this.update(this.song, this.time); })
              .catch(e => { if (generation === this.generation && e?.name !== 'AbortError') { W.done = true; W.indexFailed = true; } }).finally(() => { idx.close(); if (W.idx === idx) W.idx = null; });
            await Promise.race([earlyDone, new Promise(r => setTimeout(() => { if (generation === this.generation) W.earlyPending = false; r(); }, 4000))]);   // the first chunk waits (briefly) for the early layout; a provisional one would be engraved again
            if (generation !== this.generation) throw new DOMException('Cancelled', 'AbortError');
            await this.winLoad({ chunk: 0 }, generation);
            if (generation !== this.generation) throw new DOMException('Cancelled', 'AbortError');
            this.winSync(0); this.update(song, 0); onProgress(1);
        })();
        return task.finally(() => { if (this.task === task) this.task = null; });
    }
    winClose() { const W = this.win; if (!W) return; this.win = null; if (W.job) { W.job.cancelled = true; W.job.client.close(); } W.idx?.close(); W.pre?.close(); for (const c of W.chunks.values()) for (const u of c.urls) URL.revokeObjectURL(u); W.chunks.clear(); }
    // The layout from the index pass is final: keep chunks engraved with an identical layout, drop the others.
    winStavesKnown() { const W = this.win; if (!W?.staves) return; const sig = winLayoutSig(W.staves.defs, W.staves.ranges); if (W.provSig && W.provSig !== sig) { for (const [g, c] of W.chunks) if (c.prov) { for (const u of c.urls) URL.revokeObjectURL(u); W.chunks.delete(g); } W.runKey = null; this.windowKey = null; W.ext = null; this.layerPlan = null; this.defs = null; } for (const c of W.chunks.values()) c.prov = false; W.prov = null; }
    // The checkpoint to start from for a chunk / a clock second: the last one at or before it (null = the start of the file).
    winResume(chunk, time) { const cps = this.win.cps; let lo = 0, hi = cps.length; while (lo < hi) { const m = (lo + hi) >> 1; if (chunk !== undefined ? cps[m].bar / 48 <= chunk : cps[m].time <= time) lo = m + 1; else hi = m; } return lo ? cps[lo - 1] : null; }
    winLoad(want, generation) {
        const W = this.win, song = this.song; if (!W || W.job) return W?.job?.promise;
        if (W.failed >= 3 && performance.now() < W.retryAt) return null;
        if (!W.staves && W.earlyPending) return null;   // wait for the early staff layout (a fast byte scan); only if that fails are chunks engraved from their own provisional layout and replaced when the index pass ends
        const client = new mev_client_js_1.MevClient(makeWorker("sheet-worker.js")), thr = this.scoreOptions?.notationThreshold ?? 50000;
        const job = W.job = { key: want.chunk !== undefined ? 'c' + want.chunk : 't', time: want.time, client, final: !!W.staves, staves: W.staves, prefetch: !!want.prefetch };
        job.promise = client.request('window', { file: song.file, wasm: W.wasm, rate: song.clockRate || 44100, chunk: want.chunk, time: want.time, resume: this.winResume(want.chunk, want.time), staves: W.staves || W.prov || null,
            scoreOptions: { chords: true, notationThreshold: thr, groups: this.scoreOptions?.groups, clefMode: this.scoreOptions?.clefMode }, partial: false, pageWorkerSource: hmpScoreWorkerSource(), renderWorkers: Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) - 1)) }).then(({ result: r }) => {
            if (generation !== this.generation || this.win !== W || !r.pages.length && !r.eof) return;
            W.failed = 0; const g = r.firstBar / 48;
            if (!r.pages.length) return;
            if (W.chunks.has(g)) return;
            if (job.final && job.staves !== W.staves && !winSameStaves(job.staves, W.staves)) return;   // engraved from an early layout that the index pass then replaced
            if (!job.final && W.staves && winLayoutSig(r.defs, r.staves?.ranges) !== winLayoutSig(W.staves.defs, W.staves.ranges)) return;   // engraved with a provisional layout that the index pass has since replaced
            if (!W.staves && !W.prov) { W.prov = r.staves; W.provSig = winLayoutSig(r.defs, r.staves?.ranges); }
            const urls = [], pages = r.pages.map(pg => sheetPageUrls(pg, urls));
            if (!this.defs || W.chunks.size === 0) { this.defs = r.defs; this.sourceLayout = r.sourceLayout; this.layerPlan = null; }
            if (!W.ext) W.ext = []; if (scoreLayerExtents(W.ext, pages, r.defs)) this.layerPlan = null;
            W.chunks.set(g, { g, pages, urls, t0: pages[0].start, t1: pages.at(-1).end, eof: !!r.eof, prov: !job.final });
            W.runKey = null; this.winEvict();
        })
          .catch(e => { if (!job.cancelled && generation === this.generation && e?.name !== 'AbortError') { W.failed++; W.retryAt = performance.now() + 2000; console.warn('Score window failed:', e); } })
          .finally(() => { client.close(); if (W.job === job) W.job = null; });
        return job.promise;
    }
    winEvict() { const W = this.win, cur = this.winCurrent(this.time); if (!cur) return; for (const [g, c] of W.chunks) if (Math.abs(g - cur.g) > 1) { for (const u of c.urls) URL.revokeObjectURL(u); W.chunks.delete(g); W.runKey = null; } }
    winCurrent(time) { for (const c of this.win.chunks.values()) if (time >= c.t0 && (time < c.t1 || c.eof)) return c; return null; }
    // Called on every update(): returns true when the pages around `time` are available (this.pages is then the contiguous run of loaded chunks).
    winSync(time) {
        const W = this.win; if (!W) return true; this.time = time; const generation = this.generation;
        const cur = this.winCurrent(time);
        if (!cur) {
            // Seeked (or ran) out of the loaded chunks: load the chunk at this clock second now (a running prefetch makes way).
            if (W.job && (W.job.prefetch || W.job.key === 't' && Math.abs(W.job.time - time) > 30)) { W.job.cancelled = true; W.job.client.close(); W.job = null; }
            if (!W.job) this.winLoad({ time }, generation);
            this.showPlaceholder(); return false;
        }
        // Prefetch: the next chunk once past 35 % of this one (the previous one in the first 35 %, for reverse playback / scrubbing back).
        if (!W.job) { const span = Math.max(1e-6, cur.t1 - cur.t0), f = (time - cur.t0) / span;
            if (!cur.eof && f > .35 && !W.chunks.has(cur.g + 1)) this.winLoad({ chunk: cur.g + 1, prefetch: true }, generation);
            else if (cur.g > 0 && f < .35 && !W.chunks.has(cur.g - 1)) this.winLoad({ chunk: cur.g - 1, prefetch: true }, generation); }
        this.winEvict();
        // The contiguous run around the current chunk.
        let lo = cur.g, hi = cur.g; while (W.chunks.has(lo - 1)) lo--; while (W.chunks.has(hi + 1)) hi++;
        const key = lo + ':' + hi + ':' + (this.scoreOptions ? JSON.stringify(this.scoreOptions.groups) + this.scoreOptions.chords + (this.scoreOptions.clefMode || '') : '');
        if (W.runKey !== key || !this.pages) {
            const run = []; for (let g = lo; g <= hi; g++) run.push(...W.chunks.get(g).pages);
            if (!this.layerPlan) this.layerPlan = scoreLayerPlan(this.defs, W.ext || [], this.scoreOptions);
            this.sourcePages = run; this.pages = run.map(pg => ({ ...pg, height: this.layerPlan.height })); this.timeline = null; this.counts = null; W.runKey = key; this.windowKey = null;
        }
        return true;
    }
    applyOptions(opts,redraw=true){this.scoreOptions=opts;if(this.win){this.layerPlan=null;this.win.runKey=null;this.windowKey=null;if(redraw)this.update(this.song,this.time);return;}if(!this.sourcePages||!this.sourceLayout)return;this.layerPlan=scoreLayerPlan(this.defs,this.ext||[],opts);this.pages=this.sourcePages.map(p=>({...p,height:this.layerPlan.height}));this.windowKey=null;if(redraw)this.update(this.song,this.time);}
    // Re-render the whole score for printing: higher pixel density and the narrower print measure width (the on-screen pages stay untouched).
    async exportPages(scale, measureWidth, onProgress = () => { }) {
        const song = this.song, generation = this.generation, count = this.sourcePages?.length;
        if (!song?.streaming || !count || this.win)
            return null;
        const wasm = await (await embeddedFetch("wasm/core.wasm")).arrayBuffer();
        if (generation !== this.generation)
            return null;
        const client = new mev_client_js_1.MevClient(makeWorker("sheet-worker.js"));
        try {
            const { result } = await client.request('prepare', { file: song.file, wasm, rate: song.clockRate || 44100, duration: song.duration, scoreOptions: { chords: true, notationThreshold: this.scoreOptions?.notationThreshold ?? 50000, groups: this.scoreOptions?.groups, clefMode: this.scoreOptions?.clefMode, exportScale: scale, exportMeasureWidth: measureWidth }, pageWorkerSource: hmpScoreWorkerSource(), renderWorkers: Math.max(1, Math.min(8, (navigator.hardwareConcurrency || 2) - 1, Math.floor((navigator.deviceMemory || 4) * 2))) }, p => { if (generation === this.generation)
                onProgress(p.progress); });
            if (generation !== this.generation || result.pages.length !== count || result.pages.some(p => !p.image))
                return null;
            const urls = [];
            const pages = result.pages.map(p => { const q = sheetPageUrls(p, urls); return { start: p.start, end: p.end, measures: p.measures, url: q.url, layers: q.layers }; });
            return { pages, scale, measureWidth, dispose() { for (const u of urls)
                    URL.revokeObjectURL(u); } };
        }
        finally {
            client.close();
        }
    }
    countAt(time) { return (0, score_pages_js_1.scoreCountAt)(this.counts, time); }
    update(song, time) { if (this.song !== song)
        return; if (this.win && !this.winSync(time)) return; let pages = this.pages, timeline = this.timeline, part = null; if (!pages?.length) { part = this.partialView(); if (!part) return; pages = part.pages; timeline = part.timeline; }
        this.time = time; if (part && (!part.n || !(time < pages[part.n - 1].end) || this.root.clientWidth <= 0)) { this.showPlaceholder(); return; }
        const w = (0, sheet_zoom_js_1.scoreWindow)(pages, time, this.root.clientWidth, this.zoom, timeline); if (!w)
        return; const key = [w.start, w.count, w.scale, part ? (w.start + w.capacity > part.n * 4 ? part.n : -1) : 0].join(':'); if (key !== this.windowKey) {
        const wrap = document.createElement('div');
        wrap.className = 'score-zoom-row'; this.phNodes = [];
        wrap.style.cssText = `position:relative;width:${w.width}px;height:${w.height}px;overflow:hidden;background:white`;
        wrap.dataset.firstMeasure = String(w.start + 1);
        wrap.dataset.startTime = String(pages[Math.floor(w.start / 4)].start);   // clock second where the first drawn measure starts (the headless tests read it)
        wrap.dataset.measureCount = String(w.count);
        wrap.dataset.scale = String(w.scale);
        const crop=(page,sourceX,left,width)=>{if(page.virtual){const ph=document.createElement('div');ph.className='score-render-ph';ph.style.cssText=`position:absolute;left:${left*w.scale}px;top:0;width:${width*w.scale}px;height:${w.height}px;display:flex;align-items:center;justify-content:center;overflow:hidden;white-space:nowrap;background:#f4f4f4;color:#555;font:${Math.max(11,15*w.scale)}px sans-serif`;ph.textContent=this.phText();wrap.append(ph);this.phNodes.push(ph);return;}const plan=this.layerPlan;const add=(url,sx,sy,dx,dy,sw,sh,imgH,blend=false)=>{if(sw<=0||sh<=0)return;const box=document.createElement('div');box.style.cssText=`position:absolute;overflow:hidden;left:${dx*w.scale}px;top:${dy*w.scale}px;width:${sw*w.scale}px;height:${sh*w.scale}px;${blend?'mix-blend-mode:multiply;':''}`;const img=document.createElement('img');img.alt='';img.draggable=false;img.src=url;img.style.cssText=`position:absolute;max-width:none;left:${-sx*w.scale}px;top:${-sy*w.scale}px;width:${score_pages_js_1.WIDTH*w.scale}px;height:${imgH*w.scale}px;display:block;pointer-events:none`;box.append(img);wrap.append(box);};
        /* header (chords, measure numbers, repeats) is its own image; every staff is its own image, put on its row by its top line (anchor) - nothing is cut out of a shared page image */
        add(page.url,sourceX,plan.headerStart,left,0,width,plan.header,score_pages_js_1.HEAD_H);
        for(let b=0;b<=4;b++){const bx=score_pages_js_1.L+b*score_pages_js_1.W;if(bx<sourceX||bx>=sourceX+width)continue;const bar=document.createElement('div'),hl=hmpHairline(left+bx-sourceX,w.scale,devicePixelRatio||1);bar.style.cssText=`position:absolute;left:${hl.left}px;top:${(65-plan.headerStart)*w.scale}px;height:${(plan.height-18-(65-plan.headerStart))*w.scale}px;width:${hl.width}px;background:#171717;pointer-events:none`;wrap.append(bar);}
        const byI=page.layerBy||(page.layerBy=new Map((page.layers||[]).map(l=>[l.i,l])));
        for(const row of plan.rows){for(const l of row.layers){const L=byI.get(l.i);if(!L)continue;const skip=sourceX===0?44:0;add(L.url,sourceX+skip,0,left+skip,row.anchor-L.above,width-skip,L.above+L.below,L.above+L.below,true);}if(sourceX===0){const lab=document.createElement('div');lab.style.cssText=`position:absolute;left:2px;top:${(row.anchor-3)*w.scale}px;width:${44*w.scale}px;font-size:${12*w.scale}px;line-height:1.25;color:#111;pointer-events:none`;lab.textContent='G'+row.group+' '+(row.clef==='treble'?'Treble':row.clef==='bass'?'Bass':'Drums');wrap.append(lab);}}};
        crop(pages[Math.floor(w.start / 4)], 0, 0, score_pages_js_1.L);
        for (const piece of w.pieces)
            crop(pages[piece.pageIndex], piece.sourceX, piece.left, piece.width);
        const edge = document.createElement('div');
        const edgeLine = hmpHairline(w.width / w.scale - 12, w.scale, devicePixelRatio || 1);
        edge.style.cssText = `position:absolute;left:${edgeLine.left}px;top:${39 * w.scale}px;bottom:${18 * w.scale}px;width:${edgeLine.width}px;background:#171717;pointer-events:none`;
        wrap.append(edge);
        this.head = document.createElement('div');
        this.head.className = 'score-raster-head';
        this.head.style.cssText = 'position:absolute;top:0;bottom:0;width:2px;background:#e00000;pointer-events:none';
        wrap.append(this.head);
        this.root.replaceChildren(wrap);
        this.wrap = wrap;
        this.windowKey = key;
    } this.head.style.left = `${w.head}px`; }
}
exports.SheetView = SheetView;

},"./score-pages.js":globalThis.__hmpModules["./score-pages.js"],"./score-repeats.js":globalThis.__hmpModules["./score-repeats.js"],"./score-notation.js":globalThis.__hmpModules["./score-notation.js"],"./sheet-zoom.js":globalThis.__hmpModules["./sheet-zoom.js"],"./reverse-recording.js":function(module,exports,require){
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.audioExtensions = void 0;
exports.isRecordingAudio = isRecordingAudio;
exports.midiName = midiName;
exports.reverseRecording = reverseRecording;
exports.addLyrics = addLyrics;
exports.embedLyricsInMidi = embedLyricsInMidi;
// Audio, models and inference runtime remain local. No CDN fallback.
exports.audioExtensions = /\.(mp3|wav|wave|ogg|oga|opus|flac|m4a|aac|aif|aiff|wma)$/i;
function isRecordingAudio(file) { return !!file && exports.audioExtensions.test(file.name) && !/^video\//i.test(file.type || ''); }
function midiName(name) { return name.replace(/\.[^.]+$/, '') + '.mid'; }
async function decode(file, signal, onStage) { const C = globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext; if (!C)
    throw Error('Web Audio decoding unavailable'); onStage('Decoding audio locally…'); const bytes = await file.arrayBuffer(); signal?.throwIfAborted(); let sourceRate = 0; if (bytes.byteLength >= 28) {
    const dv = new DataView(bytes);
    if (dv.getUint32(0) === 0x52494646 && dv.getUint32(8) === 0x57415645) {
        for (let i = 12; i + 8 <= bytes.byteLength;) {
            const n = dv.getUint32(i + 4, true);
            if (i + 8 + n > bytes.byteLength)
                break;
            if (dv.getUint32(i) === 0x666d7420 && n >= 16) {
                sourceRate = dv.getUint32(i + 12, true);
                break;
            }
            i += 8 + n + (n & 1);
        }
    }
} const b = await new C(1, 1, 44100).decodeAudioData(bytes); signal?.throwIfAborted(); if (b.duration > 1800)
    throw Error('Browser transcription limit: 30 minutes.'); async function resample(rate) { if (b.numberOfChannels===1 && b.sampleRate===rate) return b.getChannelData(0).slice(); const ctx = new C(1, Math.max(1, Math.ceil(b.duration * rate)), rate), src = ctx.createBufferSource(); src.buffer = b; src.connect(ctx.destination); src.start(); const out = await ctx.startRendering(); signal?.throwIfAborted(); return out.getChannelData(0).slice(); } const a16 = await resample(16000), a44 = sourceRate && sourceRate < 40000 ? new Float32Array() : await resample(44100); if (!a44.length)
    onStage('Percussion model skipped: source WAV below 40 kHz'); return { a16, a44 }; }
function createWorker() { return makeWorker("reverse-worker.js"); }

const reverseModelHashes = {
  'transcriber-taps.onnx':'c8b792a93e4ef2f78a9435bb9bde287bf790c87a6bb7bbeb5c32464568313931', // transcriber-taps-gpu.onnx: GRUs unrolled, Conv padded 9->12 ch (runs fully on WebGPU)
  'grouper.onnx':'fc14704c2d874d0ce88b065f416d3ce1bafcdaffbecd79997d981a03db5a6e8f',
  'drums.onnx':'3bb7679ab3993c4093d3076c682b14ffff0814fd1c66c57f5aec5214762e8e06'
};
// SHA-256 fallback for local-file/insecure contexts without SubtleCrypto.
// Process in bounded chunks and yield so model verification remains cancellable.
async function sha256Local(bytes,signal){
 const K=new Uint32Array([0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2]);
 const H=new Uint32Array([0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19]),w=new Uint32Array(64),v=new DataView(bytes),len=v.byteLength,full=len-len%64,rot=(x,n)=>(x>>>n)|(x<<(32-n));
 function block(d,p){for(let i=0;i<16;i++)w[i]=d.getUint32(p+i*4);for(let i=16;i<64;i++){let x=w[i-15],y=w[i-2];w[i]=(w[i-16]+(rot(x,7)^rot(x,18)^(x>>>3))+w[i-7]+(rot(y,17)^rot(y,19)^(y>>>10)))>>>0;}let [a,b,c,d0,e,f,g,h]=H;for(let i=0;i<64;i++){const t1=(h+(rot(e,6)^rot(e,11)^rot(e,25))+((e&f)^(~e&g))+K[i]+w[i])>>>0,t2=((rot(a,2)^rot(a,13)^rot(a,22))+((a&b)^(a&c)^(b&c)))>>>0;h=g;g=f;f=e;e=(d0+t1)>>>0;d0=c;c=b;b=a;a=(t1+t2)>>>0;}H[0]+=a;H[1]+=b;H[2]+=c;H[3]+=d0;H[4]+=e;H[5]+=f;H[6]+=g;H[7]+=h;}
 for(let p=0;p<full;p+=64){block(v,p);if(p&&p%1048576===0){signal?.throwIfAborted();await new Promise(r=>setTimeout(r,0));}}
 const tail=new Uint8Array(len-full<56?64:128);tail.set(new Uint8Array(bytes,full));tail[len-full]=128;const t=new DataView(tail.buffer);t.setUint32(tail.length-8,Math.floor(len/536870912));t.setUint32(tail.length-4,(len*8)>>>0);for(let p=0;p<tail.length;p+=64)block(t,p);signal?.throwIfAborted();return Array.from(H,x=>x.toString(16).padStart(8,'0')).join('');
}

async function reverseModelDigest(bytes,signal) {
  if (!globalThis.crypto?.subtle) return sha256Local(bytes,signal);
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('');
}
function reverseWait(promise, signal, label, timeout = 0) {
  return new Promise((resolve, reject) => {
    let timer, settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true; clearTimeout(timer);
      signal?.removeEventListener('abort', abort); fn(value);
    };
    const abort = () => finish(reject, new DOMException('Cancelled', 'AbortError'));
    Promise.resolve(promise).then(v => finish(resolve,v), e => finish(reject,e));
    if (signal?.aborted) { abort(); return; }
    signal?.addEventListener('abort',abort,{once:true});
    if (timeout) timer = setTimeout(()=>finish(reject,Error(label+' timed out.')),timeout);
  });
}
function reverseChooseModels(missing, signal) { return new Promise((resolve,reject)=>{
  if(signal?.aborted){reject(new DOMException('Cancelled','AbortError'));return;}
  // A normal overlay is inert while recording-dialog is modal. Use a real
  // top-layer dialog, so the picker and Cancel remain keyboard/mouse accessible.
  const box=document.createElement('dialog');box.id='reverse-model-picker';
  const caption=document.createElement('div');caption.className='caption';caption.textContent='Audio Transcription — ONNX models';
  const panel=document.createElement('div');panel.className='dialogbody';panel.style.maxWidth='32em';
  const msg=document.createElement('p');msg.textContent='Automatic loading failed. Select the following ONNX files from the HTML folder: '+missing.join(', ')+'. Select multiple files if needed.';
  const input=document.createElement('input');input.type='file';input.accept='.onnx';input.multiple=true;input.style.display='none';
  const bottom=document.createElement('div');bottom.className='dialogbottom';
  const choose=document.createElement('button');choose.textContent='Select ONNX files';choose.type='button';
  const cancel=document.createElement('button');cancel.textContent='Cancel';cancel.type='button';
  let settled=false;
  const finish=(error,files)=>{if(settled)return;settled=true;signal?.removeEventListener('abort',abort);if(box.open)box.close();box.remove();error?reject(error):resolve(files);};
  const abort=()=>finish(new DOMException('Cancelled','AbortError'));
  choose.onclick=()=>input.click();cancel.onclick=abort;
  box.oncancel=e=>{e.preventDefault();abort();};
  box.onclose=()=>{if(!settled)abort();};
  input.addEventListener('change',()=>{const files=Array.from(input.files||[]);if(files.length)finish(null,files);else choose.focus();});
  input.addEventListener('cancel',()=>choose.focus());
  bottom.append(choose,cancel);panel.append(msg,input,bottom);box.append(caption,panel);document.body.appendChild(box);
  signal?.addEventListener('abort',abort,{once:true});
  try{box.showModal();choose.focus();}catch(e){finish(e);}
}); }
// Retain File references, not buffers (buffers are transferred to the worker).
const reverseSelectedFiles=new Map();
const REVERSE_MODEL_FILES={'transcriber-taps.onnx':'transcriber-taps-gpu.onnx'};
async function getReverseLocalModels(onStage,signal) {
  const found={},missing=[];
  async function verify(name,bytes){
    signal?.throwIfAborted();onStage('Verifying '+name+'…');
    if(await reverseWait(reverseModelDigest(bytes,signal),signal,'Verifying '+name,120000)!==reverseModelHashes[name])throw Error('SHA-256 mismatch: '+name);
    return bytes;
  }
  for(const name of Object.keys(reverseModelHashes)){
    signal?.throwIfAborted();onStage('Loading local '+name+'…');
    const control=new AbortController(),abort=()=>control.abort(signal?.reason);
    signal?.addEventListener('abort',abort,{once:true});
    const timer=setTimeout(()=>control.abort(),120000);let bytes;
    try{
      if(location.protocol==='file:')throw Error('Local HTML requires selecting model files');const response=await (globalThis.hmpFetchAsset?hmpFetchAsset(REVERSE_MODEL_FILES[name]||name,{signal:control.signal}):fetch(hmpAssetUrl(REVERSE_MODEL_FILES[name]||name),{signal:control.signal,cache:'default'}));
      if(!response.ok)throw Error('HTTP '+response.status);bytes=await response.arrayBuffer();
    }catch(e){signal?.throwIfAborted();onStage('Automatic loading unavailable for '+name+': '+e.message);}
    finally{clearTimeout(timer);signal?.removeEventListener('abort',abort);}
    if(bytes){found[name]=await verify(name,bytes);continue;}
    const cached=reverseSelectedFiles.get(name);
    if(cached){try{found[name]=await verify(name,await reverseWait(cached.arrayBuffer(),signal,'Reading '+name,120000));continue;}catch(e){signal?.throwIfAborted();reverseSelectedFiles.delete(name);}}
    missing.push(name);
  }
  while(missing.length){
    signal?.throwIfAborted();onStage('Select missing ONNX files: '+missing.join(', '));
    const files=await reverseChooseModels(missing,signal);
    for(const name of [...missing]){
      const file=files.find(f=>f.name===name||f.name===REVERSE_MODEL_FILES[name]);if(!file)continue;
      onStage('Reading selected '+name+'…');
      found[name]=await verify(name,await reverseWait(file.arrayBuffer(),signal,'Reading '+name,120000));
      reverseSelectedFiles.set(name,file);missing.splice(missing.indexOf(name),1);
    }
  }
  return found;
}
// HMP: shown inside the transcription dialog when the run uses the integrated GPU or had to fall back to the CPU.
// Never blocks; at most once per browser session.  Pages cannot open chrome:// links, so the flag is copyable text.
function hmpGpuNotice(n){
 const dialog=document.getElementById('recording-dialog');if(!dialog)return;
 const headline=n.kind==='cpu'?'The graphics card could not be used for this file, so the transcription runs on the processor (CPU). It still works, just slower.':'This transcription runs on the built-in (integrated) graphics. It still works, just slower.';
 const old=document.getElementById('hmp-gpu-notice');if(old){if(n.kind==='cpu')old.querySelector('b').textContent=headline;return;}
 try{if(sessionStorage.getItem('hmp.gpuNotice'))return;sessionStorage.setItem('hmp.gpuNotice','1');}catch{}
 const ua=navigator.userAgent,win=/Windows/i.test(ua),browser=/Edg\//.test(ua)?'Edge':/Firefox\//.test(ua)?'Firefox':/OPR\//.test(ua)?'Opera':/Chrome\//.test(ua)?'Chrome':'';
 const name=browser||'your browser',exe={Edge:'Microsoft Edge (msedge.exe)',Firefox:'Firefox (firefox.exe)',Chrome:'Google Chrome (chrome.exe)',Opera:'Opera (opera.exe)'}[browser]||'your browser';
 const el=(tag,text,css)=>{const e=document.createElement(tag);if(text)e.textContent=text;if(css)e.style.cssText=css;return e;};
 const box=el('div','','margin:.6em 0;padding:.5em .7em;border:1px solid #888;max-width:34em;font-size:.9em;line-height:1.35');box.id='hmp-gpu-notice';box.setAttribute('role','note');
 box.append(el('b',headline),el('p','If this computer also has a separate graphics card (for example NVIDIA GeForce or AMD Radeon), you can let '+name+' use it so the next transcription is faster:','margin:.4em 0'));
 const ol=el('ol','','margin:.2em 0 .2em 1.4em;padding:0');
 const steps=win?['Press the Windows key and I together to open Settings.','Click System, then Display, then Graphics.',exe+': find it in the list. If it is not there, click "Browse" (or "Add desktop app") and choose it.','Click it, then Options (or the drop-down next to it), choose "High performance" and click Save.','Close every '+name+' window, then open '+name+' again.']:['Open your computer\'s graphics settings and set '+name+' to use the high-performance graphics card.','Close every '+name+' window, then open '+name+' again.'];
 for(const t of steps)ol.append(el('li',t));box.append(ol);
 if(browser==='Chrome'||browser==='Edge'||browser==='Opera'){
  const flag=(browser==='Edge'?'edge':browser==='Opera'?'opera':'chrome')+'://flags/#force-high-performance-gpu';
  box.append(el('p','Still slow? Copy the text below, paste it into the address bar and press Enter. Set "Force high-performance GPU" to Enabled, then click Relaunch.','margin:.4em 0 .2em'));
  const row=el('div','','display:flex;gap:.4em'),inp=el('input','','flex:1;min-width:0'),btn=el('button','Copy');
  inp.readOnly=true;inp.value=flag;inp.onfocus=()=>inp.select();btn.type='button';
  btn.onclick=async()=>{inp.focus();inp.select();let ok=false;try{await navigator.clipboard.writeText(flag);ok=true;}catch{try{ok=document.execCommand('copy');}catch{}}btn.textContent=ok?'Copied':'Press Ctrl+C';};
  row.append(inp,btn);box.append(row);
 }
 box.append(el('p','You do not need to do anything now: the transcription continues.','margin:.4em 0 0'));
 (dialog.querySelector('.dialogbottom')||dialog.lastElementChild).before(box);
 dialog.addEventListener('close',()=>box.remove(),{once:true});
}

// Render short isolated notes with the SAME HMP WASM sampler and selected SF2.
// Return only numeric RMS values, never send SoundFont sample data to transcription worker.
async function hmpMeasureTranscriptionLevels(font,keys,signal,onStage=()=>{},wasmOverride=null,renderOverride=null){
    if(!font?.rawBuffer||!Array.isArray(keys))return null;
    const wasm=wasmOverride||await (await embeddedFetch("wasm/core.wasm",{signal})).arrayBuffer();
    const render=renderOverride||require("./render-core.js").createChannelStream;
    const rate=44100,vels=[40,56,72,80,88,104,120,127],durs=[.055,.11,.18,.32,.60,1.0],levels=Object.create(null);
    const stream=await render({wasm,font:font.rawBuffer,channels:[0],rate,options:[{program:128,bank:-1}],tuning:'equal',reference:440});
    const list=[...new Set(keys)].slice(0,1024),deadline=Date.now()+120000;
    for(let j=0;j<list.length;j++){
        signal?.throwIfAborted();if(Date.now()>deadline)break;
        const key=list[j];if(!/^\d{1,3}:\d{1,3}:[0-5]$/.test(key))continue;
        const [p,k,d]=key.split(':').map(Number);if(p>127||k>127)continue;
        const length=Math.round(rate*durs[d]),row=[];
        for(const v of vels){
            const sample=stream.cursor;
            const pcm=stream.render([{s:176,ch:0,a:120,b:0,sample},{s:192,ch:0,a:p,b:0,sample},{s:144,ch:0,a:k,b:v,sample}],length);
            let power=0;for(const x of pcm)power+=x*x;
            const db=10*Math.log10(power/Math.max(1,pcm.length)+1e-30);
            row.push(db>-115?db:null);
        }
        levels[key]=row;
        if(j%16===0){onStage(`Measuring SoundFont dynamics ${j+1}/${list.length}`);await new Promise(r=>setTimeout(r,0));}
    }
    return levels;
}

async function reverseRecording(file, { signal, onStage = () => { }, decodeAudio = decode, workerFactory = createWorker, backend='gpu', keepAudio16 = null, dynamicsFont = null } = {}) {
    if (!isRecordingAudio(file)) throw Error('Select an audio file (not MIDI or video).');
    signal?.throwIfAborted();
    onStage('Checking local ONNX Runtime Web…');
    const ortFiles=await require('./ort-local.js').getLocalOrt(signal,backend==='gpu'?'jsep':'native');
    const reverseLocalModels = await getReverseLocalModels(onStage,signal);
    signal?.throwIfAborted();
    const { a16, a44 } = await reverseWait(decodeAudio(file,signal,onStage),signal,'Decoding audio',180000);
    signal?.throwIfAborted();
    if (keepAudio16) keepAudio16.a16 = a16.slice(); // the worker receives the original buffer (transferred); the optional lyrics step needs its own copy
    onStage('Starting transcription worker…');
    const worker = workerFactory();
    try {
      const midi = await new Promise((resolve,reject)=>{
        let settled=false,timer,lastStage='Starting transcription worker';
        const finish=(fn,value)=>{if(settled)return;settled=true;clearTimeout(timer);signal?.removeEventListener('abort',abort);worker.onmessage=worker.onerror=worker.onmessageerror=null;fn(value);};
        const abort=()=>finish(reject,new DOMException('Cancelled','AbortError'));
        // A worker that never loads ORT, crashes, or stops responding must not
        // leave a permanent busy modal. Timeout is per stage/window, not per song.
        const watch=()=>{clearTimeout(timer);timer=setTimeout(()=>finish(reject,Error('No transcription progress for 5 minutes at: '+lastStage+'. Check local runtime files and available memory, then retry.')),300000);};
        signal?.addEventListener('abort',abort,{once:true});
        worker.onmessage=({data})=>{
          if(data.hmpDynamicsKeys){
            watch();onStage('Measuring SoundFont note levels…');
            hmpMeasureTranscriptionLevels(dynamicsFont,data.hmpDynamicsKeys,signal,(stage)=>{if(!settled){lastStage=stage;onStage(stage);watch();}})
              .then(levels=>{if(!settled)worker.postMessage({type:'hmpDynamicsCalibration',levels});})
              .catch(err=>{if(!settled){onStage('SoundFont calibration unavailable: '+err.message);worker.postMessage({type:'hmpDynamicsCalibration',levels:null});}});
            return;
          }
          if(data.stage){lastStage=data.stage;onStage(data.stage);watch();}
          else if(data.notice){try{hmpGpuNotice(data.notice);}catch{}}else if(data.error)finish(reject,Error(data.error));
          else if(data.midi)finish(resolve,data.midi);
        };
        worker.onerror=e=>finish(reject,Error(e.message||'Transcription worker failed'));
        worker.onmessageerror=()=>finish(reject,Error('Could not receive transcription worker data'));
        if(signal?.aborted){abort();return;}
        watch();
        try{worker.postMessage({a16,a44,reverseLocalModels,ortFiles,backend,hmpCalibrateDynamics:!!dynamicsFont?.rawBuffer,gpuOverride:(()=>{try{return localStorage.getItem('hmpGpuOverride')||'';}catch{return '';}})()},[a16.buffer,a44.buffer,...Object.values(reverseLocalModels)]);}
        catch(e){finish(reject,e);}
      });
      signal?.throwIfAborted();
      if(midi.byteLength<14||String.fromCharCode(...midi.subarray(0,4))!=='MThd')throw Error('Invalid MIDI from transcription engine');
      if(!new TextDecoder().decode(midi.subarray(0,256)).includes('HMP rhythm v4'))throw Error('Stale transcription worker: expected HMP rhythm v4');
      return new File([midi],midiName(file.name),{type:'audio/midi'});
    }finally{worker.terminate();}
}

// ===== Optional lyrics (opt-in checkbox "Transcribe lyrics (vocals)") =====
// Used by standalone speech/lyrics transcription and optional MIDI lyrics.
// Opening or playing a media file never loads or runs any of this.
// Whisper large-v3-turbo (q4 ONNX) via the vendored transformers.js in assets/lyrics/, WebGPU by default (explicit CPU option), in its own worker that is
// terminated afterwards (the model must not stay in memory). The audio never leaves this computer; only the model weights are
// fetched once from huggingface.co (kept by the browser in the Cache API).
const LYRICS_MODEL_ROOT = HMP_STORAGE_BASE + 'onnx-community/whisper-large-v3-turbo/resolve/main/';
const LYRICS_HF = LYRICS_MODEL_ROOT + 'onnx/';
let lyricsClientLoad = null;
function loadLyricsClient() {
  if (globalThis.LyricsTranscriber) return Promise.resolve();
  if (!lyricsClientLoad) lyricsClientLoad = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = new URL('assets/lyrics/lyrics-client.js?v=c2bdc2c4', document.baseURI).href;
    s.onload = () => resolve();
    s.onerror = () => { lyricsClientLoad = null; s.remove(); reject(Error('the lyrics files (assets/lyrics/) could not be loaded')); };
    document.head.append(s);
  });
  return lyricsClientLoad;
}
async function lyricsModelCached() {
  try {
    if (!globalThis.caches) return false;
    const c = await caches.open('hmp-whisper-verified-v194');
    return !!(await c.match(LYRICS_HF + 'encoder_model_q4.onnx')) && !!(await c.match(LYRICS_HF + 'decoder_model_merged_q4.onnx'));
  } catch { return false; }
}
function lyricsLeft(sec) { return sec < 15 ? 'a few seconds' : sec < 90 ? 'about ' + Math.round(sec / 5) * 5 + ' s' : 'about ' + Math.ceil(sec / 60) + ' min'; }
// Runs the speech model on 16 kHz mono audio. Rejects with AbortError when `signal` aborts (the worker is terminated at once).
exports.decodeVoice = async (file, signal) => {
  const C = globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext;
  if (!C) throw Error('Web Audio decoding unavailable');
  signal?.throwIfAborted();
  const bytes = await file.arrayBuffer(); signal?.throwIfAborted();
  const b = await new C(1,1,16000).decodeAudioData(bytes);
  signal?.throwIfAborted();
  if (b.duration > 1800) throw Error('Browser transcription limit: 30 minutes.');
  if (b.numberOfChannels === 1 && b.sampleRate === 16000) return b.getChannelData(0).slice();
  const ctx = new C(1,Math.max(1,Math.ceil(b.duration*16000)),16000), src=ctx.createBufferSource();
  src.buffer=b;src.connect(ctx.destination);src.start();
  const mono=await ctx.startRendering();signal?.throwIfAborted();return mono.getChannelData(0).slice();
};
exports.transcribeLyrics = (...a) => transcribeLyrics(...a);
async function transcribeLyrics(a16, { signal, onStage = () => { }, language = 'auto', voiceOnly = false, device = 'webgpu' } = {}) {
  if (location.protocol === 'file:') throw Error('lyrics need HMP to be opened from a web address, not as a local file');
  signal?.throwIfAborted();
  device=device==='wasm'?'wasm':'webgpu';
  const backendLabel=device==='webgpu'?'WebGPU':'WASM CPU';
  onStage('Speech / lyrics ['+backendLabel+']: preparing…');
  const dur = a16.length / 16000, cached = await lyricsModelCached();
  await loadLyricsClient();
  signal?.throwIfAborted();
  // Transformers.js appends the requested filename itself.  Including {path}
  // here makes it request .../{path}/config.json literally.
  const lt = new LyricsTranscriber({ baseUrl: new URL('assets/lyrics/', document.baseURI).href, useBlob: false, workerUrl: new URL('assets/lyrics/lyrics-worker.js?v=4c51d496',document.baseURI).href, transformersUrl: new URL('assets/lyrics/transformers.min.js?v=06b48714',document.baseURI).href, wasmBase: location.protocol==='file:' ? new URL('assets/lyrics/', document.baseURI).href : HMP_STORAGE_BASE+'ort/', wasmFiles: { mjs: 'ort-wasm-simd-threaded.asyncify.mjs', wasm: 'ort-wasm-simd-threaded.asyncify.wasm' }, device, dtype: 'q4', remoteHost: LYRICS_MODEL_ROOT.replace(/onnx-community\/whisper-large-v3-turbo\/resolve\/main\/$/, ''), remotePathTemplate: '{model}/resolve/{revision}/', retries: 0, fallbackToWasm: false });
  const t0 = performance.now(), est = (40 + dur * 1.5) * 1000, WATCHDOG = 15 * 60000;
  const st = { stage: 'vad', loaded: 0, total: 0, dl: t0, runStart: 0, f: 0, evAt: 0 };
  let last = t0, dead = false, timedOut = false, timer = 0;
  const hint = voiceOnly ? '\nCancel stops speech recognition.' : '\nCancel stops only the lyrics; the MIDI is kept.';
  const render = () => {
    if (dead) return;
    const now = performance.now(); let line;
    if (st.stage === 'load' && st.total > 1e8 && st.loaded < st.total * .995) {
      const mb = x => Math.round(x / 1e6), rate = st.loaded / Math.max(1, now - st.dl) * 1000, left = rate > 0 ? (st.total - st.loaded) / rate : 0;
      line = 'Lyrics: ' + (cached ? 'loading the speech model' : 'downloading the speech model (first use only)') + ': ' + mb(st.loaded) + ' of ' + mb(st.total) + ' MB (' + Math.floor(100 * st.loaded / st.total) + '%)' + (!cached && left > 0 ? ' · ' + lyricsLeft(left) + ' left' : '');
    } else if (st.stage === 'load' && st.total > 1e8) {
      if (!st.runStart) st.runStart = now; // the model is in memory (or being set up): working on the song starts now
      line = 'Lyrics: starting the speech recognition\u2026 \u00b7 ' + lyricsLeft(Math.max(15, (est - (now - st.runStart)) / 1000)) + ' left';
    } else if (st.stage === 'load') line = 'Lyrics: ' + (cached ? 'preparing' : 'starting') + ' the speech model\u2026';
    else if (st.stage === 'vad') line = 'Lyrics: preparing the audio…';
    else {
      const total = st.f > .02 ? st.evAt - st.runStart : 0;
      const left = st.f > .02 ? total / st.f - total - (now - st.evAt) : est - (now - st.runStart);
      const eta = ' · ' + (left > 5000 ? lyricsLeft(left / 1000) + ' left' : st.f > .02 ? 'finishing soon' : 'taking a little longer than expected');
      line = st.stage === 'language' ? (voiceOnly ? 'Speech: detecting the language…' : 'Lyrics: detecting the singing language…') + eta : 'Lyrics: transcribing ' + Math.floor(st.f * 100) + '%' + eta;
    }
    onStage('['+backendLabel+'] '+line + hint);
  };
  const onAbort = () => { dead = true; clearInterval(timer); onStage(voiceOnly ? 'Speech recognition cancelled.' : 'Lyrics cancelled. Keeping the MIDI…'); lt.terminate(); };
  signal?.addEventListener('abort', onAbort, { once: true });
  timer = setInterval(() => { if (performance.now() - last > WATCHDOG) { timedOut = true; onAbort(); } else render(); }, 1000);
  const lang = language === 'auto' ? { language: null, languageCandidates: ['ko', 'ja', 'en', 'zh'] } : language === 'auto-any' ? { language: null, languageCandidates: null } : { language, languageCandidates: null };
  try {
    return await lt.transcribe(a16, {
      ...lang, signal, transfer: true,
      onLog: msg => { last = performance.now(); console.info('[Whisper]',msg); },
      onProgress: p => {
        last = performance.now();
        if (p.stage === 'load') { if (st.stage !== 'load') { st.stage = 'load'; st.dl = last; } if (p.total) { st.loaded = p.loaded || 0; st.total = p.total; } }
        else if (p.stage === 'language' || p.stage === 'transcribe') {
          if (!st.runStart) st.runStart = last;
          st.stage = p.stage;
          if (p.stage === 'transcribe') { st.f = Math.min(1, .5 * (p.done / Math.max(1, p.total)) + .5 * p.fraction); st.evAt = last; }
        }
        render();
      },
    });
  } catch (e) {
    if (timedOut) throw Error('no progress for 15 minutes');
    throw e;
  } finally {
    dead = true; clearInterval(timer); signal?.removeEventListener('abort', onAbort);
    lt.terminate(); // the speech model must not stay in memory
  }
}
// Adds one lyric meta event (FF 05) per line as a new "Lyrics" track at the end of a format-1 MIDI file made by the transcriber.
// Times are converted with the file's own tempo map. Text uses the karaoke convention: "\" starts the text, "/" starts a new line.
function embedLyricsInMidi(bytes, events) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 14 || dv.getUint32(0) !== 0x4d546864) throw Error('not a standard MIDI file');
  const headLen = dv.getUint32(4), format = dv.getUint16(8), ntrks = dv.getUint16(10), div = dv.getUint16(12);
  if (format !== 1 || !div || (div & 0x8000) || ntrks >= 65535) throw Error('unsupported MIDI layout');
  const tempos = [];
  for (let p = 8 + headLen, seen = 0; p + 8 <= bytes.length && seen < ntrks;) {
    const len = dv.getUint32(p + 4), end = Math.min(bytes.length, p + 8 + len);
    if (dv.getUint32(p) === 0x4d54726b) {
      seen++;
      let i = p + 8, tick = 0, run = 0;
      const vlq = () => { let v = 0, b; do { b = bytes[i++]; v = v * 128 + (b & 127); } while ((b & 128) && i < end); return v; };
      while (i < end) {
        tick += vlq();
        let s = bytes[i];
        if (s < 0x80) s = run; else { i++; if (s < 0xf0) run = s; }
        if (s === 0xff) { const type = bytes[i++], n = vlq(); if (type === 0x51 && n === 3) tempos.push([tick, bytes[i] << 16 | bytes[i + 1] << 8 | bytes[i + 2]]); i += n; if (type === 0x2f) break; }
        else if (s === 0xf0 || s === 0xf7) { const n = vlq(); i += n; }   // (`i += vlq()` reads i before vlq() advances it: one byte short)
        else i += (s >> 4 === 0xc || s >> 4 === 0xd) ? 1 : 2;
      }
    }
    p += 8 + len;
  }
  tempos.sort((a, b) => a[0] - b[0]);
  const map = [[0, 0, 500000]]; // [tick, seconds, microseconds per quarter note]
  for (const [t, us] of tempos) { const l = map[map.length - 1]; if (t === l[0]) l[2] = us; else map.push([t, l[1] + (t - l[0]) * l[2] / 1e6 / div, us]); }
  const toTick = s => { let lo = 0, hi = map.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (map[m][1] <= s) lo = m; else hi = m - 1; } return Math.max(0, Math.round(map[lo][0] + (s - map[lo][1]) * 1e6 * div / map[lo][2])); };
  const vlqBytes = v => { const t = [v & 127]; v = Math.floor(v / 128); while (v > 0) { t.unshift((v & 127) | 128); v = Math.floor(v / 128); } return t; };
  const meta = (type, data) => [0xff, type, ...vlqBytes(data.length), ...data];
  const enc = new TextEncoder(), tr = [0, ...meta(3, Array.from(enc.encode('Lyrics')))];
  let prev = 0, used = false;
  for (const [sec, raw] of events) {
    const text = String(raw).replace(/[\\/\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (!text) continue;
    let tick = toTick(sec); if (used && tick <= prev) tick = prev + 1;
    tr.push(...vlqBytes(tick - prev), ...meta(5, Array.from(enc.encode((used ? '/' : '\\') + text))));
    prev = tick; used = true;
  }
  if (!used) throw Error('no lyric lines');
  tr.push(0, 0xff, 0x2f, 0);
  const out = new Uint8Array(bytes.length + 8 + tr.length);
  out.set(bytes);
  out.set([0x4d, 0x54, 0x72, 0x6b, tr.length >>> 24, (tr.length >>> 16) & 255, (tr.length >>> 8) & 255, tr.length & 255], bytes.length);
  out.set(tr, bytes.length + 8);
  new DataView(out.buffer).setUint16(10, ntrks + 1);
  return out;
}
// Never throws: whatever happens (cancel, download problem, out of memory, empty result) the finished MIDI is returned.
// -> { file: File (MIDI, with lyrics when possible), lrc: File|null, lines: number, note: string (short user message, '' when all is fine) }
async function addLyrics(midi, a16, { signal, onStage = () => { }, language = 'auto', device = 'webgpu' } = {}) {
  const out = { file: midi, lrc: null, transcript: null, lines: 0, note: '' };
  try {
    const { lines, meta } = await transcribeLyrics(a16, { signal, onStage, language, device });
    if (!lines || !lines.length) { out.note = 'No lyrics were found in this audio (it may be instrumental). The MIDI is unchanged.'; return out; }
    out.lines = lines.length;
    out.transcript = {lines,name:midi.name,language:meta?.language};
    const base = midi.name.replace(/\.[^.]+$/, '');
    out.lrc = new File([LyricsTranscriber.toLRC(lines, { meta: { ti: base } })], base + '.lrc', { type: 'text/plain;charset=utf-8' });
    onStage('Adding the lyrics to the MIDI…');
    try { out.file = new File([embedLyricsInMidi(new Uint8Array(await midi.arrayBuffer()), LyricsTranscriber.toMidiLyricEvents(lines))], midi.name, { type: 'audio/midi' }); }
    catch (e) { console.warn('Could not embed lyrics in the MIDI', e); out.note = 'The transcription was exported separately (lyrics could not be added to the MIDI).'; }
  } catch (e) {
    out.lrc = null; out.transcript = null; out.lines = 0; out.file = midi;
    if (e?.name === 'AbortError' || signal?.aborted) out.note = 'Lyrics cancelled. The MIDI was kept without lyrics.';
    else {
      console.warn('Lyrics failed', e);
      const m = String(e?.message || e);
      const why = /memory|alloc|RangeError|out of/i.test(m) ? 'there was not enough memory' : /no progress|timed out/i.test(m) ? 'it stopped responding' : /fetch|network|load|import|HTTP|file/i.test(m) ? 'the speech model or its files could not be loaded (check the internet connection)' : 'something went wrong';
      out.note = 'Lyrics could not be created: ' + why + '. The MIDI is ready without lyrics.' + (/protobuf|ONNX|SHA-256|WebGPU|GpuBroken/i.test(m) ? ' Details: '+m : '');
    }
  }
  return out;
}

},"./visual-timeline.js":globalThis.__hmpModules["./visual-timeline.js"],"./subtitles.js":globalThis.__hmpModules["./subtitles.js"],"./playlist.js":function(module,exports,require){
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.playlistDisplayName = exports.isVideoFile = exports.Playlist = void 0;
const subtitles_js_1 = require("./subtitles.js");
// File handles only; decoding is deferred until an entry is selected.
class Playlist {
    constructor() { this.items = []; this.current = null; this.serial = 0; this.subtitles = new Map(); this.mode = 'normal'; this.repeatOne = false; }
    append(files, { reversed = false } = {}) { const added = Array.from(files, file => ({ id: ++this.serial, file, reversed: !!reversed, subtitle: this.subtitles.get((0, subtitles_js_1.mediaStem)(file.name)) || null })); this.items.push(...added); return added[0] || null; }
    replace(files) { this.clear(); return this.append(files); }
    attach(file) { const key = (0, subtitles_js_1.mediaStem)(file.name); this.subtitles.set(key, file); const matches = this.items.filter(x => (0, subtitles_js_1.mediaStem)(x.file.name) === key); for (const x of matches)
        x.subtitle = file; return matches; }
    select(id) { const item = this.items.find(x => x.id === id); if (item)
        this.current = id; return item || null; }
    setMode(mode) { if (!['normal', 'shuffle', 'loop'].includes(mode))
        throw new RangeError('Invalid playlist mode'); this.mode = mode; }
    next(random = Math.random, automatic = false) {
        const eligible = item => !hmpVisualMountFor(item.file);
        const current = this.items.findIndex(item => item.id === this.current);
        const item = this.items[current];
        if (automatic && this.repeatOne && item && eligible(item)) return item;
        if (this.mode === 'shuffle') {
            const choices = this.items.filter(eligible);
            if (!choices.length) return null;
            return choices[Math.min(choices.length - 1, Math.max(0, Math.floor(random() * choices.length)))];
        }
        for (let i = current + 1; i < this.items.length; i++) {
            if (eligible(this.items[i])) return this.items[i];
        }
        return this.mode === 'loop' ? this.items.find(eligible) || null : null;
    }
    move(id, target, after = false) { if (id === target)
        return false; const i = this.items.findIndex(x => x.id === id); if (i < 0 || !this.items.some(x => x.id === target))
        return false; const [item] = this.items.splice(i, 1); const j = this.items.findIndex(x => x.id === target); this.items.splice(j + (after ? 1 : 0), 0, item); return true; }
    remove(id) { const i = this.items.findIndex(x => x.id === id); if (i < 0)
        return null; const wasCurrent = this.current === id; this.items.splice(i, 1); const next = this.items[i] || this.items[i - 1] || null; let timedNeighbor = null;
        if (wasCurrent) {
            this.current = null;
            timedNeighbor = this.items.slice(i).find(item => !hmpVisualMountFor(item.file)) ||
                this.items.slice(0, i).reverse().find(item => !hmpVisualMountFor(item.file)) || null;
        }
        return { wasCurrent, next, timedNeighbor }; }
    clear() { this.items = []; this.current = null; this.subtitles.clear(); }
}
exports.Playlist = Playlist;
const isVideoFile = f => hmpForcedCodecs.has(f)?hmpForcedCodecs.get(f)==="video":/^video\//i.test(f.type || '') || (!/^audio\//i.test(f.type || '') && /\.(mp4|m4v|webm|ogv|mov|mkv|avi|mpeg|mpg|wmv|3gp|3g2|flv|f4v|ts|mts|m2ts|vob|asf|rm|rmvb|mxf|divx|nut|ogm)$/i.test(f.name));
exports.isVideoFile = isVideoFile;
const playlistDisplayName = item => item.file.name + (item.reversed ? ' (transcribed)' : '');
exports.playlistDisplayName = playlistDisplayName;

},"./large-pcm.js":function(module,exports,require){
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.LargePCM = exports.PCMWorkers = exports.MEV_MAX_BUFFER = exports.MEV_START_BUFFER = void 0;
exports.partitionChannels = partitionChannels;
exports.chooseGroups = chooseGroups;
exports.synthesisOptions = synthesisOptions;
const singing_js_1 = require("./singing.js");
const mev_cache_js_1 = require("./mev-cache.js");
const packed_mev_js_1 = require("./packed-mev.js");
const mev_client_js_1 = require("./mev-client.js");
const pcm_progress_js_1 = require("./pcm-progress.js");
const pcm_cache_js_1 = require("./pcm-cache.js");
function partitionChannels(channels, weights, n) { const groups = Array.from({ length: n }, () => []), loads = Array(n).fill(0); for (const ch of [...channels].sort((a, b) => (weights[b] || 0) - (weights[a] || 0) || a - b)) {
    const i = loads.indexOf(Math.min(...loads));
    groups[i].push(ch);
    loads[i] += weights[ch] || 1;
} return groups.filter(g => g.length); }
exports.MEV_START_BUFFER = 2, exports.MEV_MAX_BUFFER = 8;
function chooseGroups(song, fontBytes, hardware = 2, deviceMemory = 4, packed = null) { const mem = deviceMemory * 1024 * 1024 * 1024, budget=hmpSynthMemoryBudget(), packedBytes=packed?packed.pages.flat().reduce((n,p)=>n+p.byteLength,0):0, sharedBytes=packed?packedBytes:0, perWorker=2*fontBytes+32*1024*1024, cacheReserve=packed?0:Math.min(getMidiCacheBytes(),Math.ceil(song.file.size/(1024*1024))*1024*1024*Math.min(16,Math.floor(hardware)||1,song.channels.length||1),budget/2), n=Math.max(1,Math.min(16,Math.floor(hardware)||1,song.channels.length||1,Math.floor((budget-sharedBytes-cacheReserve)/Math.max(1,perWorker)))); const groups=partitionChannels(song.channels,song.weights||[],n);return groups.length?groups.map(g=>g.sort((a,b)=>a-b)):[[]]; }
// Shared PCM producer used by playback and file export. Only completed PCM is retained.
const HMP_PCM_INIT_STALL_MS = 180000, HMP_PCM_CHUNK_STALL_MS = 90000;
function hmpStallGuard(pool, promise, ms, message) { let timer; return Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => { const e = Error(message); e.hmpStall = true; reject(e); pool.close(); }, ms); })]).finally(() => clearTimeout(timer)); }
class PCMWorkers {
    constructor() { this.clients = []; this.closed = false; }
    async init(song, synth, opts, wasm, onProgress = () => { }) { if (this.closed)
        throw new DOMException('Cancelled', 'AbortError'); const packed = opts.mode === 'pcm' ? null : await (0, mev_cache_js_1.getPackedMev)(song, wasm, p => { if (!this.closed)
        onProgress(p, 1); }); if (this.closed)
        throw new DOMException('Cancelled', 'AbortError'); const groups=chooseGroups(song,synth.font.rawBuffer.byteLength,hmpSynthThreads(),globalThis.navigator?.deviceMemory||4,packed); const cacheBytes = packed ? undefined : Math.max(1024*1024, Math.floor(Math.min(getMidiCacheBytes(),opts.exportCacheBytes??Infinity)/1048576/groups.length)*1048576); this.hasChannels=groups.some(g=>g.length); const seek = !packed && opts.mode === 'pcm' && opts.position > 0 && song.seekIndex ? song.seekIndex.find(opts.position) : null; this.clients = groups.map(() => new mev_client_js_1.MevClient(makeWorker("large-midi-worker.js"))); this.mixer = new mev_client_js_1.MevClient(makeWorker("mix-worker.js")); const progress = groups.map(() => 0); const results = await hmpStallGuard(this, Promise.all([this.mixer.request('load', { wasm }), ...this.clients.map((c, i) => c.request('load', { ...opts, seek, wasm, midiCacheBytes:cacheBytes, file: packed ? undefined : song.file, packed: packed ? (0, packed_mev_js_1.selectPackedMev)(packed, groups[i]) : undefined, font: synth.font.rawBuffer, channels: groups[i] }, p => { progress[i] = p.progress; onProgress(progress.reduce((a, b) => a + b, 0) / groups.length, groups.length); }))]), Math.max(HMP_PCM_INIT_STALL_MS, (song.file?.size || 0) / 20971520 * 1000), 'PCM render workers did not start'); return { workers: groups.length, remaining: results[1].remaining }; }
    chunk(length, gpu = true) { return hmpStallGuard(this, this.chunkRaw(length, gpu), HMP_PCM_CHUNK_STALL_MS, 'PCM render workers stopped responding'); }
    async chunkRaw(length, gpu = true) { if(!this.hasChannels){const {result}=await this.clients[0].request('chunk',{length});return this.mixer.request('mix',{parts:[result],gpu:false},undefined,[result.buffer]);} const results = await Promise.all(this.clients.map(c=>c.request('chunk',{length,separate:true})));  const parts=results.flatMap(r=>r.parts.map((p,i)=>({ch:r.channels[i],p}))).sort((a,b)=>a.ch-b.ch).map(x=>x.p); return this.mixer.request('mix',{parts,gpu:false},undefined,parts.map(p=>p.buffer)); }
    close() { if (this.closed)
        return; this.closed = true; for (const c of this.clients)
        c.close(); this.clients = []; this.mixer?.close(); }
}
exports.PCMWorkers = PCMWorkers;
function synthesisOptions(synth, rate, speed, pitch, position, duration, mode = 'pcm') { return { mode, rate, speed, pitch, position, duration, options: structuredClone(synth.options), tuning: synth.tuning, reference: synth.reference, autoTuning: synth.autoTuning, mirror: synth.mirror }; }
class LargePCM {
    constructor(synth, onerror = () => { }) { this.synth = synth; this.onerror = onerror; this.sources = new Set(); this.closed = false; this.pending = true; this.ready = 0; this.scheduled = 0; this.next = 0; this.remaining = 1; this.started = false; this.underruns = 0; this.inGap = false; this.queue = []; this.wait = null; this.waiters = new Set(); this.segments = []; this.completed = 0; this.gate = false; }
    async init(song, position, speed, pitch, rate, reverse, progress = () => { }, mode = 'pcm') {
        this.reverse = reverse;
        this.rate = rate;
        this.stride=(this.synth.midiStereoMode==='stereo'||(this.synth.midiStereoMode!=='mono'&&song.file.size<16*1024*1024))?2:1;
        this.speed = speed;
        this.duration = song.duration;
        this.position = position;
        this.progress = progress;
        this.startedAt = performance.now();
        this.startOffset = Math.max(0, Math.floor(position / speed * rate));
        this.fullTotal = Math.max(1, (mode === 'pcm' && rate === 22050 && speed === 1 ? Math.round(song.duration * rate) : Math.ceil(song.duration / speed * rate)));
        this.startOffset=Math.min(this.startOffset,this.fullTotal-1);
        this.total = Math.max(1, this.fullTotal - this.startOffset);
        this.priorityStart=this.startOffset; this.seekReconstructed=!!this.startOffset&&!reverse;
        this.remaining = this.total;
        this.mode = mode;
        this.reusable = this.mode !== 'realtime';
        if (this.fullTotal * this.stride * 4 > 512 * 1024 * 1024)
            throw Error('PCM output memory limit exceeded');
        if (this.reusable) {
            const config=JSON.stringify(["v89-sf2-midi-stereo", this.stride, this.mode, rate, speed, pitch, reverse, this.synth.options, this.synth.tuning, this.synth.reference, this.synth.autoTuning, this.synth.mirror]);this.memoryKey=hmpMemoryPCMKey(song.file,this.synth.font.rawBuffer,config);this.cacheKey = hmpWarmPCM.has(this.memoryKey)?null:await (0, pcm_cache_js_1.pcmCacheKey)(song.file, this.synth.font.rawBuffer, config);
            if (this.closed)
                return;
            let cached = hmpWarmPCM.get(this.memoryKey);const fromWarm=!!cached;if(!cached)cached=await (0, pcm_cache_js_1.readPCMCache)(this.cacheKey, 0, rate);
            if (cached && cached.length === this.fullTotal*this.stride) {
                this.startOffset = 0;
                this.priorityStart=0;this.seekReconstructed=false;
                this.position = 0;
            }
            else {
                cached = null;
                if (cached?.length !== this.total*this.stride)
                    cached = null;
            }
            if (this.closed)
                return;
            if (cached) {
                this.samples = cached;
                this.total = this.ready = this.remaining = cached.length/this.stride;this.tailDone=true;
                this.pending = false;
                this.gate = true;
                this.backend = fromWarm?'Prepared playlist WAV cache':'IndexedDB WAV cache';
                this.progress(1, 0, false, 0, this.backend);
                return;
            }
            this.fullSamples=new Float32Array(this.fullTotal*this.stride);this.samples=this.fullSamples.subarray(this.startOffset*this.stride);
        }
        const response = await embeddedFetch("wasm/core.wasm");
        if (!response.ok)
            throw Error('WASM loading failed');
        const wasm = await response.arrayBuffer();
        if (this.closed)
            return;
        this.pool = new PCMWorkers();
        const opts = {...synthesisOptions(this.synth, rate, speed, pitch, reverse ? 0 : position, song.duration, this.mode),stereo:this.stride===2};
        this.prefixConfig={song,wasm,opts:{...opts,position:0}};this.hmpOpts=opts;this.hmpBaseOffset=Math.floor(opts.position/opts.speed*rate);
        const { workers, remaining } = await this.pool.init(song, this.synth, opts, wasm, (p, w) => this.progress(p * .35, 0, false, w, "MEV encoding"));
        if (this.closed)
            return;
        this.startedAt = performance.now();
        this.workers = workers;
        this.renderTotal = remaining;
        this.rendered = 0;
        let resolve, reject;
        const prepared = new Promise((a, b) => { resolve = a; reject = b; });
        this.resolvePrepared = resolve;
        this.rejectPrepared = reject;
        this.task = this.produce().catch(e => { if (!this.closed) {
            reject(e);
            this.close();
            this.onerror(e);
        } });
        await prepared;
    }
    async hmpChunk(count) { for (let attempt = 0; ; attempt++) {
        try { return await this.pool.chunk(count, this.mode !== 'realtime'); }
        catch (e) { if (!e.hmpStall || this.closed || attempt >= 2) throw e; }
        // Restart the worker set at the first frame not yet rendered.
        console.warn('PCM render stalled; restarting workers at frame ' + (this.hmpBaseOffset + this.rendered));
        this.progress(this.mode === 'mev-pcm' ? .35 + .65 * this.rendered / Math.max(1, this.renderTotal + this.priorityStart) : this.rendered / Math.max(1, this.renderTotal + this.priorityStart), 0, this.started, this.workers, 'restarting stalled workers');
        const { song, wasm } = this.prefixConfig, frame = this.hmpBaseOffset + this.rendered;
        this.pool = new PCMWorkers();
        await this.pool.init(song, this.synth, { ...this.hmpOpts, position: (frame + .5) / this.rate * this.hmpOpts.speed }, wasm);
        if (this.closed) throw new DOMException('Cancelled', 'AbortError');
    } }
    openGate() { if (!this.gate) {
        this.gate = true;
        this.resolvePrepared?.();
    } this.notify(); }
    notify() { for (const fn of [...this.waiters])
        fn(); }
    canReuse(position) { return this.reusable && !this.closed && Math.floor(position / this.speed * this.rate) >= this.startOffset; }
    async waitForPosition(position) { if (!this.reusable)
        return; const offset = Math.max(0, Math.min(this.total - 1, Math.floor(position / this.speed * this.rate) - this.startOffset)); await new Promise((resolve, reject) => { const check = () => { if (this.closed) {
        this.waiters.delete(check);
        reject(new DOMException('Cancelled', 'AbortError'));
    }
    else if (this.gate && (!this.pending || this.ready - offset >= Math.min(this.total - offset, Math.ceil(this.rate * .5)))) {
        this.waiters.delete(check);
        resolve();
    } }; this.waiters.add(check); check(); }); }
    async produce() {
        const maxAhead = Math.ceil(this.rate * exports.MEV_MAX_BUFFER);
        while (!this.closed && this.rendered < this.renderTotal) {
            if (!this.reusable && this.started && this.ready - this.scheduled > maxAhead) {
                await new Promise(r => this.wait = r);
                if (this.closed)
                    return;
            }
            const count = Math.min(16384, this.renderTotal - this.rendered), mixed = await this.hmpChunk(count);
            if (this.closed)
                return;
            this.backend = mixed.backend;
            const samples = mixed.result, from = this.rendered;
            this.rendered += count;
            if (this.reverse) {
                for (let i = 0; i < count; i++) {
                    const dest = this.fullTotal - 1 - from - i - this.startOffset;
                    if (dest >= 0 && dest < this.total)
                        for(let c=0;c<this.stride;c++)this.samples[dest*this.stride+c]=samples[i*this.stride+c];
                }
            }
            else {
                if (this.reusable)
                    this.samples.set(samples, this.ready*this.stride);
                else
                    this.queue.push(samples);
                this.ready += count;
            }
            const eta = (0, pcm_progress_js_1.estimateRemaining)((performance.now() - this.startedAt) / 1000, this.rendered, this.renderTotal);
            const phaseTotal=this.renderTotal+this.priorityStart;const f=this.rendered/Math.max(1,phaseTotal);this.progress(this.mode === 'mev-pcm' ? .35 + .65*f : f, eta, this.started, this.workers, this.backend);
            if (!this.reverse && (this.ready >= this.total || (this.mode === 'realtime' ? this.ready >= Math.min(this.total, this.rate * exports.MEV_START_BUFFER) : (0, pcm_progress_js_1.mayStart)(eta, this.total / this.rate, this.ready / this.rate, this.total / this.rate, 1, this.mode === 'mev-pcm' ? .25 : .5))))
                this.openGate();
            this.notify();
            if (this.started)
                this.pump();
        }
        if (this.closed)
            return;
        if (this.reverse)
            this.ready = this.total;
        this.pool.close();this.tailDone=true;
        this.openGate();
        if(this.reusable&&this.priorityStart>0){
          const prefix=this.priorityStart, {song,wasm,opts}=this.prefixConfig;let done=0;
          // Forward playback: fill [0,cursor) only after [cursor,end) completes.
          // Reverse playback requires chronological synthesis for state; regenerate from zero here.
          this.pool=new PCMWorkers();await this.pool.init(song,this.synth,opts,wasm);
          const limit=this.reverse?this.fullTotal:prefix;
          while(!this.closed&&done<limit){const {result}=await this.pool.chunk(Math.min(16384,limit-done),false);if(this.closed)return;if(!result.length)throw Error('PCM prefix returned no samples');
            if(this.reverse){for(let i=0;i<result.length/this.stride;i++){const dest=this.fullTotal-1-done-i;if(dest>=0&&dest<prefix)for(let c=0;c<this.stride;c++)this.fullSamples[dest*this.stride+c]=result[i*this.stride+c];}}else this.fullSamples.set(result,done*this.stride);
            done+=result.length/this.stride;if(!this.reverse)this.prefixReady=done;const f=(this.total+Math.min(prefix,this.reverse?done/limit*prefix:done))/this.fullTotal;this.progress(Math.min(.999,this.mode==='mev-pcm'?.35+.65*f:f),0,this.started,this.workers,'Filling earlier PCM');
          }if(this.closed)return;this.pool.close();
          this.samples=this.fullSamples;this.scheduled+=prefix;this.ready=this.total=this.fullTotal;this.startOffset=0;this.position=0;this.remaining=this.total-this.scheduled;
        }
        this.pending=false;this.notify();this.progress(1,0,this.started,this.workers,this.backend);
        if(this.reusable&&!this.seekReconstructed)this.cacheTask=(0,pcm_cache_js_1.writePCMCache)(this.cacheKey,this.startOffset,this.rate,this.samples);
    }
    start(anchor, position = this.position) { if (this.reusable && !this.gate)
        throw Error("PCM start gate not satisfied"); this.started = true; this.inGap = false; this.next = anchor; this.completed = 0; this.segments = []; this.scheduled = this.reusable ? Math.max(0, Math.min(this.total - 1, Math.floor(position / this.speed * this.rate) - this.startOffset)) : 0; this.remaining = this.total - this.scheduled; this.pump(); }
    pump() { if (this.closed || !this.started)
        return; const ctx = this.synth.ctx, now = ctx.currentTime; while (this.segments.length && this.segments[0].at + this.segments[0].duration <= now)
        this.completed += this.segments.shift().duration; if (this.next < now && this.scheduled < this.total && !this.inGap) {
        this.inGap = true;
        this.underruns++;
        this.onUnderrun?.(this.underruns);
    } while (this.next - now < .6) {
        let a;
        if (this.reusable) {
            if (this.scheduled >= this.ready)
                break;
            a = this.samples.subarray(this.scheduled*this.stride, Math.min(this.ready, this.scheduled + 16384)*this.stride);
        }
        else {
            if (!this.queue.length)
                break;
            a = this.queue.shift();
        }
        if (this.next < now) {
            this.next = now + .02;
            this.inGap = false;
        }
        const frames=a.length/this.stride,b=ctx.createBuffer(this.stride,frames,this.rate);
        for(let c=0;c<this.stride;c++){let channel;if(this.stride===1)channel=a;else{channel=new Float32Array(frames);for(let i=0;i<frames;i++)channel[i]=a[i*this.stride+c];}
            if(this.vocal)channel=(0,singing_js_1.mixVocal)(channel,this.vocal,this.startOffset+this.scheduled,this.rate,this.reverse);
            b.getChannelData(c).set(channel);
        }
        const src = ctx.createBufferSource();
        src.buffer = b;
        src.connect(this.synth.master);
        this.sources.add(src);
        src.onended = () => { this.sources.delete(src); src.disconnect(); };
        src.start(this.next);
        this.segments.push({ at: this.next, duration: b.duration });
        this.next += b.duration;
        this.scheduled += frames;
        this.remaining = this.total - this.scheduled;
    } if (this.wait) {
        const w = this.wait;
        this.wait = null;
        w();
    } }
    get elapsed() { const now = this.synth.ctx.currentTime; return this.completed + this.segments.reduce((n, s) => n + Math.max(0, Math.min(s.duration, now - s.at)), 0); }
    detach() { this.started = false; for (const s of this.sources) {
        try {
            s.stop();
            s.disconnect();
        }
        catch { }
    } this.sources.clear(); this.segments = []; this.completed = 0; }
    close() { if (this.closed)
        return; this.closed = true; this.rejectPrepared?.(new DOMException('Cancelled', 'AbortError')); this.pool?.close(); this.wait?.(); this.wait = null; this.queue = []; this.detach(); this.notify(); }
}
exports.LargePCM = LargePCM;

},"./packed-mev.js":function(module,exports,require){
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.selectPackedMev = selectPackedMev;
// The canonical MEV index is built (packCanonicalMev) and iterated (openPackedMev) only in large-midi-worker.js; the page only slices the transferable pages per channel group.
function selectPackedMev(packed, channels) { return { rate: packed.rate, total: packed.total, compressed:!!packed.compressed, ver: packed.ver, pages: [...channels.map(k => packed.pages[k]), packed.pages[16]] }; }

},"./mev-cursor.js":globalThis.__hmpModules["./mev-cursor.js"],"./pcm-progress.js":function(module,exports,require){
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.ProgressivePCM = void 0;
exports.estimateRemaining = estimateRemaining;
exports.mayStart = mayStart;
const hmp_rules_js_1 = require("./hmp-rules.js");
const mev_client_js_1 = require("./mev-client.js");
function estimateRemaining(elapsed, done, total) { return done > 0 ? Math.max(0, elapsed * (total - done) / done) : Infinity; }
function mayStart(eta, duration, readySeconds, remainingSeconds, speed = 1, ratio = .5) { return remainingSeconds === 0 || (eta < duration * ratio && readySeconds >= Math.min(.5, remainingSeconds) && readySeconds > 0 && eta < remainingSeconds / speed); }
// Same forward PCM sample clock and quantization as renderSong; workers retain DSP state.
class ProgressivePCM {
    constructor(synth, onerror = () => { }) { this.synth = synth; this.onerror = onerror; this.clients = []; this.sources = new Set(); this.closed = false; this.pending = true; this.ready = 0; this.next = 0; this.scheduled = 0; this.started = false; this.remaining = 1; this.anchor = 0; this.underruns = 0; }
    async init(song, position, speed, pitch, rate, reverse = false, progress = () => { }) {
        this.rate = rate;
        this.speed = speed;
        this.reverse = reverse;
        this.progress = progress;
        this.duration = song.duration;
        this.startedAt = performance.now();
        const samples = song.clockRate === rate ? song.events.map(e => e.sample) : (0, hmp_rules_js_1.sampleClock)(song.events, song.division, rate, 1), events = song.events.map((e, i) => ({ ...e, sample: samples[i] }));
        this.total = Math.max(1, samples.at(-1) ?? Math.ceil(song.duration * rate));
        if (this.total * 8 > 512 * 1024 * 1024)
            throw Error('PCM memory limit exceeded');
        this.offset = Math.min(this.total, Math.floor(position * rate));
        this.startOffset = reverse ? 0 : this.offset;
        this.scheduled = this.offset;
        this.ready = this.startOffset;
        this.remaining = this.total - this.offset;
        const r = await embeddedFetch("wasm/core.wasm");
        if (!r.ok)
            throw Error('WASM loading failed');
        const wasm = await r.arrayBuffer();
        if (this.closed)
            return;
        const active = [...new Set(events.filter(e => e.s < 240).map(e => e.ch))], n = Math.min(hmpSynthThreads(), Math.max(1, active.length), Math.max(1, Math.floor(hmpSynthMemoryBudget() / (this.total * 8)))), groups = Array.from({ length: n }, () => []);
        active.forEach((ch, i) => groups[i % n].push(ch));
        this.samples = new Float32Array(this.total);
        const opts = { wasm, font: this.synth.font.rawBuffer, rate, speed: 1, pitch, options: structuredClone(this.synth.options), tuning: this.synth.tuning, reference: this.synth.reference, autoTuning: this.synth.autoTuning, mirror: this.synth.mirror };
        this.clients = groups.map(() => new mev_client_js_1.MevClient(makeWorker("pcm-progress-worker.js")));
        await Promise.all(this.clients.map((c, i) => c.request('load', { ...opts, channels: groups[i], prefix: events.filter(e => e.sample < this.startOffset && (groups[i].includes(e.ch) || e.meta === 89)), events: events.filter(e => e.sample >= this.startOffset && (groups[i].includes(e.ch) || e.meta === 89)).map(e => ({ ...e, sample: e.sample - this.startOffset })) })));
        if (this.closed)
            return;
        // Start after the ETA threshold and a contiguous buffer are available, then keep rendering.
        let resolve, reject;
        const prepared = new Promise((a, b) => { resolve = a; reject = b; });
        this.resolvePrepared = resolve;
        this.rejectPrepared = reject;
        this.task = this.produce().catch(e => { if (this.closed)
            return; reject(e); this.onerror(e); });
        await prepared;
    }
    async produce() {
        let notified = false;
        while (!this.closed && this.ready < this.total) {
            const count = Math.min(16384, this.total - this.ready), parts = await Promise.all(this.clients.map(c => c.request('chunk', { length: count })));
            if (this.closed)
                return;
            for (let i = 0; i < count; i++) {
                let v = 0;
                for (const p of parts)
                    v += p.result[i];
                const raw = Math.max(-2147483648, Math.min(2147483647, Math.trunc(v * 2147483648)));
                this.samples[this.reverse ? this.total - this.ready - i - 1 : this.ready + i] = (raw >> 16) / 32768;
            }
            this.ready += count;
            const eta = estimateRemaining((performance.now() - this.startedAt) / 1000, this.ready - this.startOffset, this.total - this.startOffset), available = this.reverse && this.ready < this.total ? 0 : Math.max(0, this.ready - this.offset) / this.rate;
            this.progress((this.ready - this.startOffset) / Math.max(1, this.total - this.startOffset), eta, this.started);
            if (!notified && (this.ready === this.total || mayStart(eta, this.duration, available, (this.total - this.offset) / this.rate, this.speed))) {
                notified = true;
                this.resolvePrepared();
            }
            if (this.started)
                this.pump();
        }
        if (this.closed)
            return;
        this.pending = false;
        this.clients.forEach(c => c.close());
        this.clients = [];
        this.progress(1, 0, this.started);
        if (this.started)
            this.pump();
    }
    start(anchor) { this.started = true; this.next = this.anchor = anchor; this.pump(); }
    pump() { if (this.closed || !this.started)
        return; const ctx = this.synth.ctx, available = this.reverse && this.ready < this.total ? 0 : this.ready; while (this.scheduled < available && this.next - ctx.currentTime < .6) {
        const n = Math.min(Math.ceil(this.rate * .12), available - this.scheduled);
        if (this.next < ctx.currentTime) {
            const gap = ctx.currentTime + .02 - this.next;
            this.next += gap;
            this.anchor += gap;
            this.underruns++;
        }
        const b = ctx.createBuffer(1, n, this.rate);
        b.getChannelData(0).set(this.samples.subarray(this.scheduled, this.scheduled + n));
        const src = ctx.createBufferSource();
        src.buffer = b;
        src.playbackRate.value = this.speed;
        src.connect(this.synth.master);
        this.sources.add(src);
        src.onended = () => { this.sources.delete(src); src.disconnect(); };
        src.start(this.next);
        this.next += n / this.rate / this.speed;
        this.scheduled += n;
        this.remaining = this.total - this.scheduled;
    } }
    get elapsed() { return Math.max(0, Math.min(this.next, this.synth.ctx.currentTime) - this.anchor); }
    close() { if (this.closed)
        return; this.closed = true; this.rejectPrepared?.(new DOMException('Cancelled', 'AbortError')); for (const c of this.clients)
        c.close(); this.clients = []; for (const s of this.sources) {
        try {
            s.stop();
            s.disconnect();
        }
        catch { }
    } this.sources.clear(); }
}
exports.ProgressivePCM = ProgressivePCM;

},"./hmp-rules.js":globalThis.__hmpModules["./hmp-rules.js"],"./pcm-cache.js":globalThis.__hmpModules["./pcm-cache.js"],"./wav-export.js":function(module,exports,require){
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.encodeWavAsync = encodeWavAsync;
async function encodeWavAsync(audio, { hmpPCM = false } = {}, signal) { const n = audio.length, ch = audio.numberOfChannels, b = new ArrayBuffer(44 + n * ch * 2), d = new DataView(b); new Uint8Array(b).set(HmpWavHeader.make({ frames: n, rate: audio.sampleRate, channels: ch, bits: 16 })); const data = Array.from({ length: ch }, (_, i) => audio.getChannelData(i)); for (let i = 0, p = 44; i < n; i++) {
    if ((i & 65535) === 0) {
        await new Promise(r => setTimeout(r, 0));
        signal?.throwIfAborted();
    }
    for (let j = 0; j < ch; j++, p += 2)
        d.setInt16(p, Math.max(-32768, Math.min(32767, Math.round(Math.max(-1, Math.min(1, data[j][i])) * (hmpPCM ? 32768 : 32767)))), true);
} return b; }

},"./media-view.js":function(module,exports,require){
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.Spectrogram = exports.isAudioFile = void 0;
exports.countAt = countAt;
const stft_js_1 = require("./stft.js");
const isAudioFile = f => hmpForcedCodecs.has(f)?hmpForcedCodecs.get(f)==="audio":/^audio\//i.test(f.type || '') || /\.(mp3|wav|wave|ogg|oga|opus|flac|m4a|aac|aif|aiff|webm|mp4|wma|ape|wv|tta|tak|alac|amr|awb|ac3|eac3|dts|mka|au|snd|caf|mp2|mpa|ra|spx|voc|adts|aifc|m4b|m4p|a64|dsf|dff|oma|at3|rf64|bw64|w64|rifx)$/i.test(f.name);
exports.isAudioFile = isAudioFile;
function countAt(times, t) { let lo = 0, hi = times.length; while (lo < hi) {
    const m = (lo + hi) >>> 1;
    if (times[m] <= t)
        lo = m + 1;
    else
        hi = m;
} return lo; }
// Logarithmic frequency axis; fixed ten-second source-time window.
// Smooth scrolling: every STFT column is painted exactly once, at its own time, into an offscreen "world" buffer
// (world pixel = round(time * pps), a pure function of the column's time; nothing is ever shifted when columns arrive).
// Each animation frame the visible window is blitted from that buffer at a fractional (sub-pixel) offset for the
// current smoothed playback time T (see hmpViewTime), so the picture scrolls at a constant speed whatever the arrival
// pattern of columns. Columns not computed yet simply stay blank at their time position; the view never waits.
const hmpSpecLUT = (() => { const lut = new Uint32Array(256), le = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1; for (let v = 0; v < 256; v++) {
    const h = 240 - v * .94, l = v / 255 * .55, a = Math.min(l, 1 - l), k = n => (n + h / 30) % 12, f = n => Math.round(255 * (l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1)))), r = f(0), g = f(8), b = f(4);
    lut[v] = le ? ((255 << 24) | (b << 16) | (g << 8) | r) >>> 0 : ((r << 24) | (g << 16) | (b << 8) | 255) >>> 0;
} return lut; })();
// Text that moves with the time axis is drawn from cached sprites with drawImage, so it has a true sub-pixel x
// everywhere (fillText may snap glyphs to whole pixels, which makes moving text vibrate).
const hmpTextSprites = new Map(), hmpTextWidths = new Map();
let hmpMeasureCtx = null;
function hmpTextWidth(font, s) { const key = font + '|' + s; let w = hmpTextWidths.get(key); if (w === undefined) { if (hmpTextWidths.size > 3000) hmpTextWidths.clear(); const m = hmpMeasureCtx ??= document.createElement('canvas').getContext('2d'); m.font = font; w = m.measureText(s).width; hmpTextWidths.set(key, w); } return w; }
// Peak detection / track thresholds (raw column units: 1 unit = 1/2.55 dB, 255 = 0 dBFS, 0 = -100 dBFS).
const HMP_PK = {
    abs: 56,        // a peak must be at least -78 dBFS
    rel: 90,        // ... and within 35 dB of the loudest bin of its column
    prom: 46,       // ... and at least 18 dB above the median of the 33 bins around it (the local noise floor)
    skirt: 76,      // ... and no bin within +-8 bins may be more than 30 dB above it (window side lobes of a loud neighbour)
    kmin: 40,       // Hz range searched
    kmax: 12000,
    perFrame: 16,   // strongest peaks kept per column and channel
    confirm: .03,   // a track must live this long (>= 1, <= 3 frames) before its dot is made: noise peaks last 1 frame
    gap: .045,      // a track survives this long without a peak (frames); then it ends and a later peak is a NEW sound
    tolBins: 1.2,   // frame-to-frame frequency tolerance: max(1.2 bins, 30 cents)
    tolCents: 30,
    dip: 46,        // re-attack of a continuing track: level fell >= 18 dB below its maximum ...
    rise: 38,       // ... and rose >= 15 dB above the lowest point: a new onset of the same pitch
    warm: .25,      // after a seek / switch-on, tracks already sounding are not onsets for this long
    cap: 8,         // labels per second at 90 px per second (scaled with the zoom)
};
const HMP_NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
class Spectrogram {
    constructor(canvas) { this.canvas = canvas; this.g = canvas.getContext('2d'); this.buf = document.createElement('canvas'); this.bg = this.buf.getContext('2d'); this.span = 10; this.off = 0; this.fz = null; this.nyq = 22050; this.tClock = 0; this.Tv = 0; this.zoomDirty = false; this.peaksOn = false; this.peakLabel = 'freq'; this.refHz = 440; this.refFn = null; this.pk = []; this.trk = []; this.lblAcc = []; this.lblDirty = false; this.cand = []; this.win = new Uint8Array(33); this.initInput(); this.config = (0, stft_js_1.stftConfig)(); this.base = null; this.pw = this.ph = this.BW = 0; this.pps = 1; this.bufCh = this.bufRate = 0; this.chOff = 0; this.chAcc = 0; this.visC = null; this.visN = 1; this.vAcc = 0; this.colRem = 0; this.rowKey = ''; this.layoutGen = 0; this.hud = []; this.scale = 'log'; this.display = 'fft'; this.az = null; this.needReplay = false; this.trimTick = 0; this.waveSource = null; this.waveSourceOwned = false; this.waveRefineToken = 0; this.waveRefineBusy = false; this.reset(); }
    // wipe: forget every painted column. reset: new media (or leaving the mode). start: a new feed session; the painted
    // columns are kept (they are still correct for the same media), so a pause/seek does not blank the picture.
    // The world buffer is opaque (blank columns are the background colour): an opaque blit is much cheaper than a blended one.
    blank(x, wd) { this.bg.fillStyle = '#080a12'; this.bg.fillRect(x, 0, wd, this.buf.height); if (this.wvSet) this.wvSet.fill(0, x, x + wd); if (this.wvExact) this.wvExact.fill(0, x, x + wd); }
    setWaveSource(source, owned = false) {
        if (this.waveSource === source) return;
        if (this.waveSourceOwned && this.waveSource?.close) try { this.waveSource.close(); } catch {}
        this.waveSource = source || null; this.waveSourceOwned = !!owned; if(source?.channels)this.channels=source.channels;
        ++this.waveRefineToken; this.waveRefineBusy = false; this.waveSamples = null; this.waveSampleError = null; this.dirty = true; if(this.display==='wave'&&this.span<1/this.waveRate()){this.span=1/this.waveRate();this.zoomDirty=true;}
    }
    waveRate() { return this.waveSource?.rate || this.session?.rate || this.bufRate || this.nyq * 2 || 44100; }
    sampleDetail() { const nv=this.vis(this.channels||1);return this.display === 'wave' && this.span*this.waveRate() <= Math.max(1,Math.min(131072,Math.floor(2*1048576/(4*nv))-4)); }
    requestWaveRefine() {
        if (!this.sampleDetail() || this.waveRefineBusy) return;
        const src = this.waveSource, rate = this.waveRate();
        if (!src?.decode || !(rate > 0)) return;
        const n = src.channels || this.channels || 1, c0 = this.chFirst(n), nv = this.vis(n);
        const total = Number.isSafeInteger(src.frames) ? src.frames : Math.round(src.duration * rate);
        if (!Number.isSafeInteger(total) || total < 1) return;
        // Include a neighbour on either side for line continuity. Absolute integer sample indices,
        // not rounded milliseconds or FFT hop indices, address the PCM source.
        const first = Math.max(src.firstFrame||0, Math.min(total, Math.floor((this.Tv - this.span) * rate) - 1));
        const last = Math.max(first, Math.min(total, Math.ceil(this.Tv * rate) + 2));
        if (last <= first) return;
        const old = this.waveSamples;
        if (old?.source === src && old.first <= first && old.last >= last && old.c0 === c0 && old.nv === nv) return;
        // Limit retained Float32 samples to 4 MiB and each decoder request to 1 MiB.
        // Visible channels only are retained; very wide multichannel sources are decoded in short blocks.
        const cap = Math.max(1, Math.floor(4 * 1048576 / (4 * nv)));
        if (last - first > cap) return;
        const pad = Math.min(Math.max(16, last-first), Math.floor((cap - (last-first))/2));
        const a = Math.max(src.firstFrame||0, first-pad), b = Math.min(total, last+pad), step = Math.max(1, Math.min(4096, Math.floor(1048576/(4*n)), Math.floor((src.decodeRate || rate)*2)));
        const token = this.waveRefineToken; this.waveRefineBusy = true;
        const run = async () => {
            try {
                const planes = Array.from({length:nv},()=>new Float32Array(b-a));
                for (let f=a; f<b; f+=step) {
                    const count=Math.min(step,b-f), data=await src.decode(f,count);
                    if (token!==this.waveRefineToken || src!==this.waveSource) return;
                    if (!data || data.length<n || data.some(p=>p.length!==count)) throw Error('PCM samples not ready');
                    for(let k=0;k<nv;k++)planes[k].set(data[c0+k],f-a);
                }
                this.waveSamples={source:src,rate,first:a,last:b,c0,nv,planes};this.waveSampleError=null;
            } catch(e) { if(token===this.waveRefineToken)this.waveSampleError=String(e?.message||e); }
            finally { if(token===this.waveRefineToken){this.waveRefineBusy=false;this.dirty=true;} }
        };
        // Avoid a hot loop when progressive MIDI synthesis has not produced this range yet.
        const now=performance.now();if(this.waveSampleError && now-(this.waveRefineAt||0)<250){this.waveRefineBusy=false;return;}
        this.waveRefineAt=now;run();
    }
    drawSampleWave(g,w,left,ph,T,pps) {
        this.requestWaveRefine();
        g.fillStyle='#080a12';g.fillRect(left,0,w-left,ph);
        const data=this.waveSamples, n=this.channels||1, c0=this.chFirst(n), nv=this.vis(n), rate=this.waveRate();
        if (!data || data.source!==this.waveSource || data.c0!==c0 || data.nv!==nv || data.rate!==rate) {
            g.fillStyle='#bbb';g.font='11px Arial';g.fillText(this.waveSampleError?'PCM read: '+this.waveSampleError:this.waveSource?.decode?'Reading PCM samples…':'Sample-level PCM unavailable',left+8,ph/2);return;
        }
        const a=Math.max(data.first,Math.floor((T-this.span)*rate)-1), b=Math.min(data.last,Math.ceil(T*rate)+2);
        const [u0,u1]=this.zoomRange(), L=Math.max(1e-9,u1-u0), X=i=>w+(i/rate-T)*pps, spacing=pps/rate;
        g.save();g.beginPath();g.rect(left,0,w-left,ph);g.clip();g.lineWidth=1;g.strokeStyle='#8fd8ff';g.fillStyle='#8fd8ff';
        for(let k=0;k<nv;k++){
            const y0=Math.floor(k*ph/nv),y1=Math.floor((k+1)*ph/nv),p=data.planes[k],Y=i=>y1-1-((p[i-data.first]+1)/2-u0)/L*Math.max(1,y1-y0-1);
            g.save();g.beginPath();g.rect(left,y0,w-left,y1-y0);g.clip();g.beginPath();
            if(spacing>=1){for(let i=a;i<b;i++){const x=X(i),y=Y(i);if(i===a)g.moveTo(x,y);else g.lineTo(x,y);}}
            else { // Exact min/max of the samples in each screen column, not STFT-sized blocks.
                for(let i=a;i<b;){const col=Math.floor(X(i));let mn=Y(i),mx=mn,j=i+1;while(j<b&&Math.floor(X(j))===col){const v=Y(j++);mn=Math.min(mn,v);mx=Math.max(mx,v);}g.moveTo(col+.5,mn);g.lineTo(col+.5,Math.max(mn+1,mx));i=j;}
            }
            g.stroke();
            if(spacing>=5)for(let i=a;i<b;i++){const x=X(i),y=Y(i);g.fillRect(x-1.5,y-1.5,3,3);}
            g.restore();
        }
        g.restore();
    }
    wipe() { this.blank(0, this.buf.width); this.queue = []; this.hist = []; this.prev = null; this.needReplay = false; this.dirty = true; this.pk = []; this.trk = []; this.lblAcc = []; this.pkT = undefined; this.pkF = 0; this.pkN = 0; }
    // Frequency axis: 'log' (default) or 'linear'. Columns are kept (hist), so switching re-maps them without a new STFT.
    setScale(v) { const disp = v === 'wave' ? 'wave' : 'fft'; v = v === 'linear' ? 'linear' : 'log'; if (v === this.scale && disp === this.display) return; const sw = disp !== this.display; this.scale = v; this.display = disp; if(disp==='fft'&&this.span<1){this.span=1;this.zoomDirty=true;} this.lblDirty = true; this.rowKey = ''; this.needReplay = true; this.dirty = true; if (sw) this.repeak(); }
    reset() { this.setWaveSource(null); this.worker?.terminate(); this.worker = null; this.session = null; this.pending = 0; this.bufCh = 0; this.chOff = 0; this.chAcc = 0; this.visC = null; this.wipe(); this.resetZoom(); }
    start(rate, channels, position, speed, clear) { this.worker?.terminate(); this.worker = null; this.pending = 0; this.queue = []; this.prev = null; if (channels !== this.bufCh) { this.chOff = 0; this.visC = null; } if (clear || channels !== this.bufCh || rate !== this.bufRate) this.wipe(); this.bufCh = channels; this.bufRate = rate; this.session = { rate, channels, position, speed }; this.channels = channels; this.openWorker(); }
    configure(size, overlap) { const next = (0, stft_js_1.stftConfig)(size, overlap); if (next.size === this.config.size && next.overlap === this.config.overlap)
        return; this.config = next; this.worker?.terminate(); this.worker = null; this.pending = 0; this.rowKey = ''; this.wipe(); if (this.session)
        this.openWorker(); }
    openWorker() { const session = this.session, worker = this.worker = makeWorker("stft-worker.js"); worker.onmessage = ({ data: m }) => { if (this.worker !== worker)
        return; if (m.type === 'frames') {
        this.pending = Math.max(0, this.pending - 1);
        for (const f of m.frames)
            this.queue.push({ time: session.timeAt?.(f.offset / session.rate) ?? session.position + f.offset / session.rate * session.speed, db: f.db });
        if (this.queue.length > 6000) { // hidden tab: no animation frames paint the queue; keep the newest ~1.5 windows
            const end = this.queue[this.queue.length - 1].time;
            this.queue = this.queue.filter(f => Math.abs(f.time-end)<=this.span*1.5);
            if (this.queue.length > 6000) this.queue.splice(0, this.queue.length - 6000);
        }
    }
    else if (m.type === 'error') {
        this.onerror?.(Error(m.message));
        worker.terminate();
        this.worker = null;
    } }; worker.onerror = e => { if (this.worker === worker) {
        this.onerror?.(Error(e.message || 'STFT worker failed'));
        worker.terminate();
        this.worker = null;
    } }; const config = this.config; this.wasmPromise ??= embeddedFetch("wasm/stft.wasm").then(r => { if (!r.ok)
        throw Error('STFT WASM load failed'); return r.arrayBuffer(); }); this.workerReady = this.wasmPromise.then(wasm => { if (this.worker === worker)
        worker.postMessage({ type: 'init', ...session, ...config, wasm }); }).catch(e => { if (this.worker === worker) {
        this.onerror?.(e);
        worker.terminate();
        this.worker = null;
    } }); }
    feed(data, offset) { if (!this.worker || this.pending >= 16)
        return; this.pending++; const worker = this.worker; this.workerReady.then(() => { if (this.worker === worker)
        worker.postMessage({ type: 'pcm', data, offset }, data.map(a => a.buffer)); }); }
    hudRects() { const c = this.canvas, out = []; let cb = null; for (const id of ['lyrics', 'subtitle']) { const el = document.getElementById(id); if (!el || el.hidden || !el.textContent) continue; cb = cb || c.getBoundingClientRect(); const rg = document.createRange(); rg.selectNodeContents(el); for (const r of rg.getClientRects()) { const q = [r.left - cb.left - 3, r.top - cb.top - 2, r.right - cb.left + 3, r.bottom - cb.top + 2]; if (q[2] > q[0] && q[3] > q[1]) out.push(q); } } return out; }
    layout(pw, ph) { this.pw = pw; this.ph = ph; this.pps = pw / this.span; this.BW = Math.ceil(pw * 2.5) + 64; this.buf.width = this.BW; this.buf.height = ph; this.blank(0, this.BW); this.base = null; this.rowKey = ''; this.dirty = true; this.lblDirty = true; this.layoutGen++; }
    // Move the buffer's world origin (rare: every ~15 s of playback, a resize, or a seek outside the buffer). Normal forward
    // motion shifts the painted pixels; anything else clears and repaints from the retained columns (hist).
    rebase(nb) { const bg = this.bg, bw = this.BW, ph = this.ph, sh = this.base === null ? 0 : nb - this.base; if (sh > 0 && sh < bw) { bg.drawImage(this.buf, sh, 0, bw - sh, ph, 0, 0, bw - sh, ph); if (this.wvSet && this.wvSet.length === bw) { const nv = this.wvMn.length / bw; this.wvSet.copyWithin(0, sh, bw); this.wvMn.copyWithin(0, sh * nv, bw * nv); this.wvMx.copyWithin(0, sh * nv, bw * nv); this.wvExact?.copyWithin(0, sh, bw); } this.blank(bw - sh, sh); if (this.hist.some(f => f.time * this.pps > this.base + bw)) this.needReplay = true; }
    else if(sh<0&&-sh<bw){const d=-sh;bg.drawImage(this.buf,0,0,bw-d,ph,d,0,bw-d,ph);if(this.wvSet&&this.wvSet.length===bw){const nv=this.wvMn.length/bw;this.wvSet.copyWithin(d,0,bw-d);this.wvMn.copyWithin(d*nv,0,(bw-d)*nv);this.wvMx.copyWithin(d*nv,0,(bw-d)*nv);this.wvExact?.copyWithin(d,0,bw-d);}this.blank(0,d);if(this.hist.some(f=>f.lo*this.pps<this.base))this.needReplay=true;}
    else { this.blank(0, bw); this.needReplay = true; }
    this.base = nb; }
    // Output row -> the db index range of a column that feeds it (one band per channel). Log: the sample point of the
    // log axis (unchanged look). Linear: the maximum over the bins the row spans.
    // Channel window. The plot shows vis(n) channel bands; band k shows channel chFirst(n) + k. Default: min(n, 3) bands.
    // The wheel over the channel column sets another count (visC, null = default): more bands = shorter bands, never shorter
    // than 14 px (visMax). The count is an integer, so the bands tile the plot exactly. The scrollbar and Shift+wheel move the
    // window only while some channels are hidden (vis < n); then chOff is in [0, n - vis]. With vis = n: no scrollbar, chOff 0.
    visMax(n) { return this.ph > 0 ? Math.min(n, Math.max(1, Math.floor(this.ph / 14))) : n; }
    vis(n) { return Math.max(1, Math.min(this.visMax(n), this.visC === null ? Math.min(n, 3) : this.visC)); }
    chFirst(n) { return Math.max(0, Math.min(n - this.vis(n), this.chOff | 0)); }
    setChOff(v) { const n = this.channels || 1; v = Math.max(0, Math.min(n - this.vis(n), Math.round(v))); if (v === this.chOff) return; this.chOff = v; this.zoomDirty = true; this.lblDirty = true; this.dirty = true; }
    // Channel column (n >= 2): a 34 px strip at the far left (1x), left of the frequency / amplitude gutter.
    chColLeft(n) { return n >= 2 ? 34 : 0; }
    gutLeft(w) { return Math.min(74, Math.floor(w / 3)); }
    // Wheel over the channel column: dir > 0 = one more band (shorter bands), dir < 0 = one fewer (taller bands). The first
    // visible channel is kept when it still fits.
    wheelVis(dir) { const n = this.channels || 1; if (n < 2 || !dir) return; const cur = this.vis(n), want = Math.max(1, Math.min(this.visMax(n), cur + (dir > 0 ? 1 : -1))); if (want === cur) return; const c0 = this.chFirst(n); this.visC = want; this.chOff = Math.max(0, Math.min(n - want, c0)); this.zoomDirty = true; this.lblDirty = true; this.dirty = true; }
    // Double-click on the channel column: back to the default band count.
    resetVis() { const n = this.channels || 1; if (this.visC === null) return; const c0 = this.chFirst(n); this.visC = null; this.chOff = Math.max(0, Math.min(n - this.vis(n), c0)); this.zoomDirty = true; this.lblDirty = true; this.dirty = true; }
    // Scrollbar geometry (canvas pixels) on the right edge of the plot, or null when every channel fits. Thumb = ph * vis / n.
    sbGeom() { const n = this.channels || 1, nv = this.vis(n), ph = this.ph; if (nv >= n || !(ph > 0)) return null; const tl = ph * nv / n, W = 9; return { x: this.canvas.width - W, w: W, tl, ty: this.chFirst(n) / (n - nv) * (ph - tl), n, nv }; }
    sbDrag(yTop) { const g = this.sbGeom(); if (!g) return; this.setChOff(yTop / Math.max(1e-9, this.ph - g.tl) * (g.n - g.nv)); }
    // Channel column labels ('ch1', 'ch2' ... centred in each visible band), the scrollbar, and its 'ch a-b / n' label.
    drawChBar(g, w, left, ph, txt) {
        const n = this.channels || 1, nv = this.vis(n), c0 = this.chFirst(n), cw = this.chColLeft(n), sb = this.sbGeom();
        if (cw) {
            g.font = '10px Arial'; g.fillStyle = '#ddd';
            for (let k = 0; k < nv; k++) { const y0 = Math.floor(k * ph / nv), y1 = Math.floor((k + 1) * ph / nv), t = 'ch' + (c0 + k + 1); txt(t, Math.max(1, (cw - this.width(g.font, t)) / 2), (y0 + y1) / 2); }
            g.fillStyle = '#ffffff36'; g.fillRect(cw - 1, 0, 1, ph); g.font = '11px Arial';
        }
        if (!sb) return;
        g.fillStyle = '#ffffff22'; g.fillRect(sb.x, 0, sb.w, ph); g.fillStyle = '#ffffffa0'; g.fillRect(sb.x + 1, Math.round(sb.ty), sb.w - 2, Math.max(1, Math.round(sb.tl)));
        const lab = 'ch ' + (c0 + 1) + '-' + (c0 + nv) + ' / ' + n; g.font = '10px Arial'; g.fillStyle = '#ffe066'; txt(lab, 3, ph + 20); g.font = '11px Arial';
    }
    rk(n, bc) { return this.ph + ':' + n + ':' + this.vis(n) + ':' + this.chFirst(n) + ':' + bc + ':' + this.scale + ':' + (this.fz ? this.fz[0].toFixed(3) + '-' + this.fz[1].toFixed(3) : '') + ':' + this.display + ':' + (this.az ? this.az[0].toFixed(4) + '-' + this.az[1].toFixed(4) : ''); }
    buildRows(n, binCount) { const ph = this.ph, ri = this.rowIdx = new Int32Array(ph), rc = this.rowCnt = new Int32Array(ph), lin = this.scale === 'linear', zoomed = !!this.fz, rf = this.rowFrac = zoomed ? new Uint8Array(ph) : null, [u0, u1] = this.zoomRange(), L = u1 - u0;
        const nv = this.vis(n), c0 = this.chFirst(n);
        for (let k = 0; k < nv; k++) {
            const ch = c0 + k, y0 = Math.floor(k * ph / nv), y1 = Math.floor((k + 1) * ph / nv), den = Math.max(1, y1 - y0 - 1);
            for (let y = y0; y < y1; y++) {
                const j = y1 - 1 - y;
                if (zoomed) { // frequency zoom: the visible range [u0, u1] of the axis; rows narrower than a bin interpolate between neighbouring bins
                    const u = u0 + j / den * L, bf = lin ? u * (binCount - 1) : Math.pow(binCount, u) - 1, half = lin ? L * (binCount - 1) / (2 * den) : 0;
                    if (lin && half >= .5) { const lo = Math.max(0, Math.round(bf - half)), hi = Math.min(binCount - 1, Math.round(bf + half)); ri[y] = ch * binCount + lo; rc[y] = hi - lo + 1; }
                    else { let i = Math.floor(bf), fr = Math.min(255, Math.round((bf - i) * 256)); if (i >= binCount - 1) { i = binCount - 1; fr = 0; } else if (i < 0) { i = 0; fr = 0; } ri[y] = ch * binCount + i; rc[y] = 1; rf[y] = fr; }
                }
                else if (lin) {
                    const c = j / den * (binCount - 1), half = (binCount - 1) / (2 * den);
                    let lo = Math.round(c), hi = lo;
                    if (half >= .5) { lo = Math.max(0, Math.round(c - half)); hi = Math.min(binCount - 1, Math.round(c + half)); }
                    ri[y] = ch * binCount + lo;
                    rc[y] = hi - lo + 1;
                }
                else {
                    ri[y] = ch * binCount + Math.min(binCount - 1, Math.floor(Math.pow(binCount, j / den) - 1));
                    rc[y] = 1;
                }
            }
        }
        this.rowKey = this.rk(n, binCount); }

    // Paint STFT columns. Column k covers world pixels [round(lo*pps), round(time*pps)); a pixel therefore belongs to
    // one column whatever the order or batching of arrivals. Contiguous runs go in with one putImageData. Columns that
    // own at least one pixel are remembered in hist (bounded by the window), for repaints after a resize/scale switch.
    paintItems(items, record) { if (this.display === 'wave') return this.paintWave(items, record); if (!items.length || this.base === null)
        return; const pps = this.pps, base = this.base, end = base + this.BW, ph = this.ph, n = this.bufCh || 1, binCount = this.config.size / 2 + 1;
        if (this.rowKey !== this.rk(n, binCount))
            this.buildRows(n, binCount);
        const ri = this.rowIdx, rc = this.rowCnt, rf = this.rowFrac, bg = this.bg;
        let run = [], x0 = 0, x1 = 0;
        const flush = () => { if (!run.length)
            return; const wd = x1 - x0, img = new ImageData(wd, ph), u = new Uint32Array(img.data.buffer);
            for (let y = 0; y < ph; y++) {
                const row = y * wd - x0, i0 = ri[y], cnt = rc[y], fr = rf ? rf[y] : 0;
                for (const c of run) {
                    const db = c[2];
                    let m = db[i0]; if (fr) m = (m * (256 - fr) + db[i0 + 1] * fr) >> 8;
                    for (let k = 1; k < cnt; k++) { const q = db[i0 + k]; if (q > m) m = q; }
                    const v = hmpSpecLUT[m];
                    for (let x = c[0]; x < c[1]; x++)
                        u[row + x] = v;
                }
            }
            bg.putImageData(img, x0 - base, 0);
            run = [];
        };
        for (const f of items) {
            const p0 = Math.round(f.lo * pps), p1 = Math.round(f.time * pps);
            if (record)
                this.hist.push(f);
            if (p1 <= p0)
                continue;
            if (p1 <= base || p0 >= end) { flush(); continue; }
            const a = Math.max(p0, base), b = Math.min(p1, end);
            if (run.length && (a !== x1 || b - x0 > 2048))
                flush();
            if (!run.length)
                x0 = a;
            run.push([a, b, f.db]);
            x1 = b;
        }
        flush(); }
    // Wave view (display 'wave'): the raw sound of each visible channel band, amplitude -1..1 (u = (v + 1) / 2, bottom = -1).
    // Every column carries the min and max of its hop per channel (2 bytes after the FFT bins, quantized as (v + 1) * 127.5).
    // Each pixel keeps the min of mins and the max of maxes of all columns that cover it (wvMn / wvMx, aligned to the world
    // buffer like the picture: cleared by blank, shifted by rebase), so columns that share a pixel merge, also across calls.
    // Rows are painted from those values, one ImageData run per block of up to 1024 pixels.
    paintWave(items, record) {
        if (!items.length || this.base === null)
            return;
        const base = this.base, end = base + this.BW, ph = this.ph, n = this.bufCh || 1, mo = (this.config.size / 2 + 1) * n, pps = this.pps;
        const nv = this.vis(n), c0 = this.chFirst(n), [u0, u1] = this.zoomRange(), L = u1 - u0, W = this.BW, bg = this.bg;
        if (!this.wvSet || this.wvSet.length !== W || this.wvMn.length !== W * nv) {
            this.wvSet = new Uint8Array(W);
            this.wvMn = new Uint8Array(W * nv);
            this.wvMx = new Uint8Array(W * nv);
            this.wvExact = new Uint8Array(W);
        }
        const set = this.wvSet, mnA = this.wvMn, mxA = this.wvMx;
        let t0 = W, t1 = 0;
        for (const f of items) {
            const p0 = Math.round(f.lo * pps), p1 = Math.max(p0 + 1, Math.round(f.time * pps));
            if (record)
                this.hist.push(f);
            if (p1 <= base || p0 >= end)
                continue;
            const a = Math.max(p0, base) - base, b = Math.min(p1, end) - base, db = f.db;
            for (let k = 0; k < nv; k++) {
                const o = mo + 2 * (c0 + k), mn = db[o], mx = db[o + 1];
                for (let x = a; x < b; x++) {
                    const j = x * nv + k;
                    if (!set[x]) {
                        mnA[j] = mn;
                        mxA[j] = mx;
                    }
                    else if (!this.wvExact[x]) {
                        if (mn < mnA[j])
                            mnA[j] = mn;
                        if (mx > mxA[j])
                            mxA[j] = mx;
                    }
                }
            }
            for (let x = a; x < b; x++)
                set[x] = 1;
            if (a < t0)
                t0 = a;
            if (b > t1)
                t1 = b;
        }
        if (t1 <= t0)
            return;
        const colw = new Uint32Array(new Uint8Array([143, 216, 255, 255]).buffer)[0], bgw = new Uint32Array(new Uint8Array([8, 10, 18, 255]).buffer)[0];
        for (let s = t0; s < t1;) {
            const e = Math.min(t1, s + 1024), wd = e - s, img = new ImageData(wd, ph), u = new Uint32Array(img.data.buffer), RA = new Int32Array(wd), RB = new Int32Array(wd);
            for (let k = 0; k < nv; k++) {
                const y0 = Math.floor(k * ph / nv), y1 = Math.floor((k + 1) * ph / nv), den = Math.max(1, y1 - y0 - 1);
                for (let i = 0; i < wd; i++) {
                    const x = s + i;
                    if (!set[x]) {
                        RA[i] = 1;
                        RB[i] = 0;
                        continue;
                    }
                    const j = x * nv + k, yT = y1 - 1 - (mxA[j] / 255 - u0) / L * den, yB = y1 - 1 - (mnA[j] / 255 - u0) / L * den, ra = Math.floor(yT);
                    RA[i] = Math.max(y0, ra);
                    RB[i] = Math.min(y1 - 1, Math.max(ra, Math.ceil(yB) - 1));
                }
                for (let y = y0; y < y1; y++) {
                    const row = y * wd;
                    for (let i = 0; i < wd; i++)
                        u[row + i] = y >= RA[i] && y <= RB[i] ? colw : bgw;
                }
            }
            bg.putImageData(img, s, 0);
            s = e;
        }
    }
    // Peaks are a frequency-view feature: the list is rebuilt from the retained columns whenever the view changes.
    repeak() { this.pk = []; this.trk = []; this.lblAcc = []; this.pkT = undefined; this.pkF = 0; this.pkN = 0; this.lblDirty = true; this.dirty = true; if (this.peaksOn && this.display === 'fft' && this.hist.length) this.detect(this.hist.slice().sort((a, b) => a.time - b.time)); }
    paintQueue() { const q = this.queue, s = this.session; this.queue = []; if (!q.length || !s || this.base === null)
        return; const hopT = this.config.hop / s.rate * Math.abs(s.speed), items = [];
        for (const f of q) {
            const prior=this.prev;this.prev=f.time;
            const lo=s.speed<0?f.time:prior!==null&&f.time>prior&&f.time-prior<=hopT*1.5?prior:f.time-hopT;
            const hi=s.speed<0?(prior!==null&&prior>f.time&&prior-f.time<=hopT*1.5?prior:f.time+hopT):f.time;
            items.push({ time:hi, lo, db:f.db });
        }
        this.paintItems(items, true);
        if (this.peaksOn) this.detect(items);
        if (this.hist.length > 40000) this.hist.splice(0, 10000); }
    trimHist(Tc) { const a = Math.min(Tc - Math.max(this.span * 1.3 + 1, 30), this.Tv - this.span * 1.3 - 1), b = Math.max(Tc, this.Tv) + 6; if (this.hist.length) this.hist = this.hist.filter(f => f.time >= a && f.time <= b); if (this.pk.length) this.pk = this.pk.filter(p => p.t >= a && p.t <= b); }
        // ---------------------------------------------------------------------------------------------------------------
    // Zoom. span = visible seconds (1..60). off = (time at the right edge of the view) - (playback clock): 0 is the usual
    // "now at the right edge" view. A zoom anchored away from the right edge moves it so that the time under the cursor
    // stays under the cursor; the view then keeps scrolling at the new scale (off is constant). fz = [fmin, fmax] in Hz, or
    // null for 0..Nyquist. Zooming only changes the mapping: the stored columns (hist) and peaks are re-mapped, nothing is
    // recomputed (a finer resolution would need a new STFT).
    leftPx() { return this.chColLeft(this.channels || 1) + this.gutLeft(this.canvas.width); }
    uOfHz(hz) { const bc = this.config.size / 2 + 1, bin = Math.max(0, Math.min(bc - 1, hz / this.nyq * (bc - 1))); return this.scale === 'linear' ? bin / (bc - 1) : Math.log(bin + 1) / Math.log(bc); }
    hzOfU(u) { const bc = this.config.size / 2 + 1; u = Math.max(0, Math.min(1, u)); return (this.scale === 'linear' ? u * (bc - 1) : Math.pow(bc, u) - 1) / (bc - 1) * this.nyq; }
    zoomRange() { if (this.display === 'wave') return this.az || [0, 1]; return this.fz ? [this.uOfHz(this.fz[0]), this.uOfHz(this.fz[1])] : [0, 1]; }
    // ft / ff > 1 zoom in (time / frequency). (x, y): canvas pixels of the point that must stay under the cursor.
    zoomAt(x, y, ft, ff) {
        const w = this.canvas.width, left = this.leftPx(), pw = w - left, ph = this.ph;
        if (!(pw > 8 && ph > 16 && this.pps > 0)) return;
        let ch = false;
        if (ft !== 1) {
            const xx = Math.max(left, Math.min(w, x)), s = this.Tv - (w - xx) / this.pps, ns = Math.max(this.display==='wave'?1/this.waveRate():1, Math.min(60, this.span / ft));
            if (ns !== this.span) { this.off = this.display==='wave'?Math.max(-this.tClock,Math.min((this.waveSource?.duration??this.tClock+60)-this.tClock+ns,s+(w-xx)*ns/pw-this.tClock)):Math.max(-300, Math.min(ns * .6, s + (w - xx) * ns / pw - this.tClock)); this.span = ns; this.pps = pw / ns; this.Tv = this.tClock + this.off; ch = true; } // mapping updated now: several wheel events can arrive per frame
        }
        if (ff !== 1) {
            const n = this.vis(this.channels || 1), band = Math.max(0, Math.min(n - 1, Math.floor(Math.max(0, y) * n / ph))), y0 = Math.floor(band * ph / n), y1 = Math.floor((band + 1) * ph / n), den = Math.max(1, y1 - y0 - 1);
            const frac = Math.max(0, Math.min(1, (y1 - 1 - y) / den)), [u0, u1] = this.zoomRange(), L = u1 - u0, us = u0 + frac * L, bc = this.config.size / 2 + 1;
            const wave = this.display === 'wave', nL = Math.max(wave ? .02 : this.scale === 'linear' ? 6 / (bc - 1) : .006, Math.min(1, L / ff));
            if (Math.abs(nL - L) > 1e-9) {
                let a = us - frac * nL, b = a + nL; if (a < 0) { b -= a; a = 0; } if (b > 1) { a = Math.max(0, a - (b - 1)); b = 1; }
                if (wave) this.az = (a < 1e-6 && b > 1 - 1e-6) ? null : [a < 1e-6 ? 0 : a, b > 1 - 1e-6 ? 1 : b];
                else this.fz = (a < 1e-6 && b > 1 - 1e-6) ? null : [a < 1e-6 ? 0 : this.hzOfU(a), b > 1 - 1e-6 ? this.nyq : this.hzOfU(b)]; ch = true;
            }
        }
        if (ch) { this.zoomDirty = true; this.dirty = true; }
    }
    // Which axes a gesture at (x, y) zooms: time axis (bottom strip) = time only, frequency axis (left column) = frequency only, plot = both.
    zoomRegion(x, y, ft, ff) { const ph = this.ph; if (y >= ph) ff = 1; else if (x < this.leftPx()) ft = 1; this.zoomAt(x, y, ft, ff); }
    resetZoom() { if (this.span === 10 && !this.off && !this.fz && !this.az) return; this.span = 10; this.off = 0; this.fz = null; this.az = null; this.zoomDirty = true; this.dirty = true; }
    initInput() {
        const c = this.canvas, pos = t => { const r = c.getBoundingClientRect(); return [(t.clientX - r.left) * c.width / (r.width || 1), (t.clientY - r.top) * c.height / (r.height || 1)]; };
        c.addEventListener('wheel', e => {
            if (!this.ph || c.hidden) return;
            let dy = e.deltaY; if (!dy && e.shiftKey) dy = e.deltaX; if (e.deltaMode === 1) dy *= 40; else if (e.deltaMode === 2) dy *= 400;
            e.preventDefault(); if (!dy) return;
            const [x, y] = pos(e), n = this.channels || 1, sb = this.sbGeom(), inPlot = y < this.ph;
            if (n > 1 && inPlot && x < this.chColLeft(n) && !(e.shiftKey && sb)) { // channel column: wheel down = more, shorter bands; wheel up = fewer, taller
                this.vAcc = (Math.sign(this.vAcc) === Math.sign(dy) ? this.vAcc : 0) + dy;
                if (Math.abs(this.vAcc) >= 40) { this.wheelVis(dy); this.vAcc = 0; }
                return;
            }
            if (sb && (e.shiftKey || (inPlot && x >= sb.x))) { // channel scroll, one channel per notch: Shift+wheel anywhere, or the wheel on the scrollbar
                this.chAcc = (Math.sign(this.chAcc) === Math.sign(dy) ? this.chAcc : 0) + dy;
                if (Math.abs(this.chAcc) >= 40) { this.setChOff(this.chFirst(n) + Math.sign(dy)); this.chAcc = 0; }
                return;
            }
            const z = Math.exp(-Math.max(-300, Math.min(300, dy)) * .0016);
            this.zoomRegion(x, y, z, z);
        }, { passive: false });
        c.addEventListener('dblclick', e => { const [x, y] = pos(e), n = this.channels || 1; if (n > 1 && y < this.ph && x < this.chColLeft(n)) this.resetVis(); else this.resetZoom(); });
        let pinch = null; // two-finger pinch: horizontal spread zooms time, vertical spread zooms frequency (by where the fingers are, as the wheel)
        const spread = e => { const a = pos(e.targetTouches[0]), b = pos(e.targetTouches[1]); return { dx: Math.max(24, Math.abs(a[0] - b[0])), dy: Math.max(24, Math.abs(a[1] - b[1])), x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2 }; };
        c.addEventListener('touchstart', e => { if (e.targetTouches.length === 2) { /* only two fingers that both started on the plot (a finger dragging the HUD text does not count) */ pinch = spread(e); e.preventDefault(); } else pinch = null; }, { passive: false });
        c.addEventListener('touchmove', e => {
            if (!pinch || e.targetTouches.length !== 2) return; e.preventDefault();
            const s = spread(e), lim = v => Math.max(.5, Math.min(2, v));
            this.zoomRegion(s.x, s.y, lim(s.dx / pinch.dx), lim(s.dy / pinch.dy)); pinch = s;
        }, { passive: false });
        c.addEventListener('touchend', e => { if (e.targetTouches.length < 2) pinch = null; });
        // Drag to pan (pointer events with capture: mouse, pen, one finger). Where the drag starts decides the axes, as for the wheel:
        // bottom time strip = time only, left Hz column = frequency only, plot = both. A 4 px dead zone keeps double-click (reset) clean.
        // Panning only moves the view (this.off, this.fz), it never seeks. A second finger cancels the pan and the pinch above takes over;
        // a finger that is not the first pointer (e.g. the other hand is dragging #lyrics/#subtitle, which sit above this canvas) is ignored.
        c.style.touchAction = 'none'; c.style.userSelect = 'none';
        const hover = (x, y) => { const sb = this.sbGeom(); c.style.cursor = !this.ph ? '' : sb && y < this.ph && x >= sb.x ? 'default' : y >= this.ph ? 'ew-resize' : x < this.chColLeft(this.channels || 1) ? (sb ? 'grab' : 'default') : x < this.leftPx() ? 'ns-resize' : 'grab'; };
        const pts = new Set(); let drag = null;
        c.addEventListener('pointerdown', e => {
            if (e.pointerType === 'mouse') pts.clear();
            pts.add(e.pointerId);
            if (pts.size > 1 || e.isPrimary === false) { drag = null; return; }
            if (e.button !== 0 || !this.ph || c.hidden) return;
            const [x, y] = pos(e), n = this.vis(this.channels || 1), sb = this.sbGeom();
            if (sb && y < this.ph && x >= sb.x) { // scrollbar: drag the thumb, or click the track to page by 3 channels
                if (y >= sb.ty && y <= sb.ty + sb.tl) { drag = { id: e.pointerId, sb: true, go: true, grab: y - sb.ty, x0: x, y0: y, x, y }; try { c.setPointerCapture(e.pointerId); } catch { } }
                else this.setChOff(this.chFirst(sb.n) + (y < sb.ty ? -sb.nv : sb.nv));
                return;
            }
            if (y < this.ph && x < this.chColLeft(this.channels || 1)) { // channel column: drag scrolls the channels (only while some are hidden)
                if (sb) { drag = { id: e.pointerId, col: true, last: y }; c.style.cursor = 'grabbing'; try { c.setPointerCapture(e.pointerId); } catch { } }
                return;
            }
            drag = { id: e.pointerId, x0: x, y0: y, x, y, go: false, reg: y >= this.ph ? 'time' : x < this.leftPx() ? 'freq' : 'both', band: Math.max(0, Math.min(n - 1, Math.floor(Math.max(0, y) * n / this.ph))) };
            try { c.setPointerCapture(e.pointerId); } catch { }
        });
        c.addEventListener('pointermove', e => {
            const [x, y] = pos(e), d = drag;
            if (!d || e.pointerId !== d.id) { if (!pts.size) hover(x, y); return; }
            if (d.sb) { this.sbDrag(y - d.grab); return; }
            if (d.col) { // channel column: grab the content. A move past either end is dropped (colRem = 0 there)
                const n = this.channels || 1, nv = this.vis(n);
                if (nv < n) { this.colRem += (y - d.last) / (this.ph / nv); const k = Math.trunc(this.colRem); if (k) { this.colRem -= k; const w = this.chFirst(n) - k; this.setChOff(w); if (this.chFirst(n) !== w) this.colRem = 0; } }
                d.last = y;
                return;
            }
            if (!d.go) { if (Math.hypot(x - d.x0, y - d.y0) < 4) return; d.go = true; c.style.cursor = 'grabbing'; }
            this.panBy(x - d.x, y - d.y, d); d.x = x; d.y = y;
        });
        const end = e => { pts.delete(e.pointerId); if (drag && e.pointerId === drag.id) { drag = null; const [x, y] = pos(e); hover(x, y); } };
        for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) c.addEventListener(t, end);
        c.addEventListener('pointerleave', () => { if (!drag && !pts.size) c.style.cursor = ''; });
    }
    // Pan by (dx, dy) canvas pixels: the picture follows the pointer. Time: dragging right shows earlier time. The view time is
    // clock + off, so during playback the view keeps scrolling at constant speed with the new offset (look back or ahead). Limits: at
    // most 0.6 windows ahead of the playhead, and not further back than the oldest retained column (a quarter window of it stays in view).
    // Regions without columns stay blank. Frequency: dragging down shows higher frequencies, moved in the axis domain of the current
    // scale (log or linear) and clamped to 0..Nyquist; the full range cannot move, so it needs a frequency zoom first.
    panBy(dx, dy, d) {
        let ch = false;
        if (d.reg !== 'freq' && dx && this.pps > 0) {
            const Tv0 = this.Tv; let old = Infinity, Tv = Tv0 - dx / this.pps; for (const f of this.hist) if (f.time < old) old = f.time; if (old === Infinity) old = 0;
            Tv = Math.min(Tv, Math.max(Tv0, this.tClock + this.span * .6)); Tv = Math.max(Tv, Math.min(Tv0, old + this.span * .25));
            const off = this.display==='wave'&&this.waveSource?.decode ? Math.max(-this.tClock,Math.min((this.waveSource.duration??this.tClock+60)+this.span-this.tClock,Tv0-dx/this.pps-this.tClock)) : Math.max(-300, Tv - this.tClock);
            if (off !== this.off) { this.off = off; this.Tv = this.tClock + off; this.lblDirty = true; ch = true; }
        }
        if (d.reg !== 'time' && dy && (this.display === 'wave' ? this.az : this.fz)) {
            const n = this.vis(this.channels || 1), ph = this.ph, y0 = Math.floor(d.band * ph / n), y1 = Math.floor((d.band + 1) * ph / n), den = Math.max(1, y1 - y0 - 1);
            const [u0, u1] = this.zoomRange(), L = u1 - u0, a = Math.max(0, Math.min(1 - L, u0 + dy / den * L)), b = a + L;
            if (Math.abs(a - u0) > 1e-12) { if (this.display === 'wave') this.az = (a < 1e-6 && b > 1 - 1e-6) ? null : [a < 1e-6 ? 0 : a, b > 1 - 1e-6 ? 1 : b]; else this.fz = [a < 1e-6 ? 0 : this.hzOfU(a), b > 1 - 1e-6 ? this.nyq : this.hzOfU(b)]; this.zoomDirty = true; ch = true; }
        }
        if (ch) this.dirty = true;
    }
    // ---------------------------------------------------------------------------------------------------------------
    // Peak detection. Every STFT column is searched for spectral peaks; peaks are tracked from column to column and a dot is
    // made ONLY where a sound first appears (a new track), with its frequency (or note name) beside it. Peaks are stored as
    // (time, Hz, channel) and drawn every frame from that list at x = w - (T - t) * pps, y = row of Hz, i.e. on the same
    // continuous mapping as the image, so they scroll with it and follow the axis scale / zoom without recomputing the STFT.
    // Peak (per column and channel): local maximum over +-4 bins (rejects Hann side lobes), >= HMP_PK.abs, within HMP_PK.rel of the
    // column maximum, >= HMP_PK.prom above the median of the 33 bins around it, no bin within +-8 more than HMP_PK.skirt above it,
    // 40 Hz..12 kHz, strongest HMP_PK.perFrame. Track: a peak joins the track of the previous column within max(1.2 bins, 30 cents);
    // the track is confirmed (dot made, anchored at its first column) after 1..3 columns (30 ms), survives gaps up to 45 ms, and a
    // continuing track gets a new dot only when it re-attacks (level fell 18 dB, then rose 15 dB).
    setPeaks(on) {
        on = !!on; if (on === this.peaksOn) return; this.peaksOn = on; this.pk = []; this.trk = []; this.lblAcc = []; this.pkT = undefined; this.pkF = 0; this.pkN = 0; this.lblDirty = true; this.dirty = true;
        if (on && this.hist.length) this.detect(this.hist.slice().sort((a, b) => a.time - b.time));
    }
    setPeakLabel(v) { v = v === 'note' ? 'note' : 'freq'; if (v === this.peakLabel) return; this.peakLabel = v; this.lblDirty = true; this.dirty = true; }
    labelText(hz) {
        if (this.peakLabel === 'note') { const m = Math.round(69 + 12 * Math.log2(hz / (this.refHz || 440))); return HMP_NOTE_NAMES[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1); }
        return hz < 1000 ? Math.round(hz) + ' Hz' : (hz >= 9950 ? Math.round(hz / 1000) : (hz / 1000).toFixed(1)) + 'k';
    }
    yOfHz(ch, hz) { if (this.display === 'wave') return null;
        const N = this.channels || 1, n = this.vis(N), k = ch - this.chFirst(N); if (k < 0 || k >= n) return null; const ph = this.ph, y0 = Math.floor(k * ph / n), y1 = Math.floor((k + 1) * ph / n), den = Math.max(1, y1 - y0 - 1), [u0, u1] = this.zoomRange(), u = this.uOfHz(hz);
        if (u < u0 - 1e-9 || u > u1 + 1e-9) return null;
        return y1 - 1 - (u - u0) / (u1 - u0) * den;
    }
    // Peaks of one column channel (db[o .. o+bc)) into out as {bin (fractional), a}, strongest first.
    peaksOf(db, o, bc, kLo, kHi, out) {
        out.length = 0; let cmax = 0;
        for (let k = kLo; k <= kHi; k++) { const v = db[o + k]; if (v > cmax) cmax = v; }
        const floor = Math.max(HMP_PK.abs, cmax - HMP_PK.rel), win = this.win;
        for (let k = Math.max(kLo, 9), e = Math.min(kHi, bc - 10); k <= e; k++) {
            const v = db[o + k];
            if (v < floor || v <= db[o + k - 1] || v < db[o + k + 1]) continue;
            let ok = true;
            for (let d = 2; d <= 4 && ok; d++) if (db[o + k - d] >= v || db[o + k + d] > v) ok = false;
            for (let d = 5; d <= 8 && ok; d++) if (db[o + k - d] - v > HMP_PK.skirt || db[o + k + d] - v > HMP_PK.skirt) ok = false;
            if (!ok) continue;
            let m = 0; for (let d = -16; d <= 16; d++) { const q = k + d; if (q >= 0 && q < bc) win[m++] = db[o + q]; }
            for (let i = 1; i < m; i++) { const x = win[i]; let j = i - 1; while (j >= 0 && win[j] > x) { win[j + 1] = win[j]; j--; } win[j + 1] = x; }
            if (v - win[m >> 1] < HMP_PK.prom) continue;
            const la = db[o + k - 1], lc = db[o + k + 1], dd = la - 2 * v + lc;
            out.push({ bin: k + (dd < 0 ? Math.max(-.5, Math.min(.5, .5 * (la - lc) / dd)) : 0), a: v });
        }
        out.sort((p, q) => q.a - p.a); if (out.length > HMP_PK.perFrame) out.length = HMP_PK.perFrame;
    }
    // items: columns {time, lo, db} in time order (new columns, or the retained history when switched on).
    detect(items) {
        if (!this.peaksOn || this.display === 'wave' || !items.length) return;
        const n = this.channels || 1, bc = this.config.size / 2 + 1, rate = this.session?.rate || this.bufRate || 44100, hopT = this.config.hop / rate * (this.session?.speed || 1), binHz = this.nyq / (bc - 1);
        const stride = Math.max(1, Math.floor(1 / hopT / 100)), eff = hopT * stride, confirm = Math.max(1, Math.min(3, Math.ceil(HMP_PK.confirm / eff))), gapF = Math.floor(HMP_PK.gap / eff);
        const kLo = Math.max(2, Math.ceil(HMP_PK.kmin / binHz)), kHi = Math.min(bc - 2, Math.floor(HMP_PK.kmax / binHz)), cand = this.cand, trk = this.trk, octave = Math.pow(2, HMP_PK.tolCents / 1200) - 1;
        for (const f of items) {
            if (this.pkT === undefined) this.pkWarm = f.time > .5 ? f.time + HMP_PK.warm : -1;
            else if (f.time <= this.pkT + hopT * .01) { if (f.time >= this.pkT - hopT * .5) continue; const lo = f.lo; this.pk = this.pk.filter(p => p.t < lo); this.lblDirty = true; trk.length = 0; this.pkWarm = f.time + HMP_PK.warm; } // went back (seek): forget what lies ahead
            else if (f.time - this.pkT > hopT * 3.5) { trk.length = 0; this.pkWarm = f.time + HMP_PK.warm; }                                                                          // jumped ahead (seek)
            this.pkT = f.time;
            if ((this.pkN = (this.pkN || 0) + 1) % stride) continue;
            const fid = this.pkF = (this.pkF || 0) + 1, silent = f.time < this.pkWarm;
            for (let ch = 0; ch < n; ch++) {
                this.peaksOf(f.db, ch * bc, bc, kLo, kHi, cand);
                for (const p of cand) {
                    const tol = Math.max(HMP_PK.tolBins, p.bin * octave);
                    let best = null, bd = 1e9;
                    for (const t of trk) { if (t.ch !== ch || t.used === fid) continue; const dd = Math.abs(t.bin - p.bin); if (dd <= tol && dd < bd) { bd = dd; best = t; } }
                    if (best) {
                        const t = best; t.used = t.last = fid; t.bin = p.bin; t.sum += p.bin; t.n++;
                        if (!t.dot) { if (p.a > t.hi) t.hi = t.lo = p.a; if (t.n >= confirm) { t.dot = true; if (!t.silent) this.addPeak(t.t0, t.sum / t.n * binHz, ch, t.hi, 'n'); } }
                        else if (t.armed && p.a - t.lo >= HMP_PK.rise) { this.addPeak(f.lo, p.bin * binHz, ch, p.a, 'r'); t.hi = t.lo = p.a; t.armed = false; }
                        else if (p.a >= t.hi) t.hi = t.lo = p.a;
                        else { if (p.a < t.lo) t.lo = p.a; if (t.hi - t.lo >= HMP_PK.dip) t.armed = true; }
                    } else {
                        const t = { ch, bin: p.bin, sum: p.bin, n: 1, t0: f.lo, used: fid, last: fid, hi: p.a, lo: p.a, armed: false, dot: false, silent };
                        trk.push(t); if (confirm <= 1) { t.dot = true; if (!silent) this.addPeak(t.t0, p.bin * binHz, ch, p.a, 'n'); }
                    }
                }
            }
            let m = 0; for (let i = 0; i < trk.length; i++) if (fid - trk[i].last <= gapF) trk[m++] = trk[i]; trk.length = Math.min(m, 400);
        }
    }
    addPeak(t, hz, ch, a, k) {
        const p = { t, hz, ch, a, k, y: null, show: false, txt: '', tw: 0 }; this.pk.push(p);
        if (this.pk.length > 20000) this.pk.splice(0, 5000);
        if (!this.lblDirty) this.placeLabel(p);
    }
    // Label placement is decided once per peak in world pixels (so it never changes while scrolling): skipped when it would
    // overlap a label already placed, or when more than cap labels were placed in the last second. The dot is kept either way.
    placeLabel(p) {
        p.show = false; p.y = this.yOfHz(p.ch, p.hz); if (p.y === null) return;
        const pps = this.pps, txt = p.txt = this.labelText(p.hz), tw = p.tw = hmpTextWidth('10px Arial', txt) + 6, x0 = p.t * pps + 3, x1 = x0 + tw, acc = this.lblAcc, cap = Math.ceil(HMP_PK.cap * Math.max(1, pps / 90));
        let cnt = 0;
        for (let i = acc.length - 1; i >= 0; i--) { const a = acc[i]; if (a.t < p.t - 3) break; if (a.t > p.t - 1) cnt++; if (a.x0 < x1 && a.x1 > x0 && Math.abs(a.y - p.y) < 11) return; }
        if (cnt >= cap) return;
        acc.push({ x0, x1, y: p.y, t: p.t }); if (acc.length > 800) acc.splice(0, 400); p.show = true;
    }
    layoutPeaks(T) { this.lblAcc = []; const a = T - this.span - 2, b = Math.max(T, this.tClock) + 2; for (const p of this.pk) { if (p.t < a || p.t > b) { p.show = false; continue; } this.placeLabel(p); } }
    drawPeaks(g, w, left, pw, ph, T, pps) {
        const list = this.pk; if (!this.peaksOn || this.display === 'wave' || !list.length) return;
        // the list is in (nearly) time order: start at the first peak that can be on screen (small margin for the out-of-order ones)
        const tmin = T - this.span - 1.5; let lo = 0, hi = list.length; while (lo < hi) { const q = (lo + hi) >> 1; if (list[q].t < tmin) lo = q + 1; else hi = q; }
        const i0 = Math.max(0, lo - 80);
        let dot = this.dotCv; // dot sprite (white, dark ring), drawn at a fractional position: much cheaper than 800 arcs per frame
        if (!dot) { dot = this.dotCv = document.createElement('canvas'); dot.width = dot.height = 9; const q = dot.getContext('2d'); q.beginPath(); q.arc(4.5, 4.5, 3.4, 0, 6.2832); q.fillStyle = '#000d'; q.fill(); q.beginPath(); q.arc(4.5, 4.5, 2.5, 0, 6.2832); q.fillStyle = '#fff'; q.fill(); }
        g.save(); g.beginPath(); g.rect(left, 0, pw, ph); g.clip();
        for (let i = i0; i < list.length; i++) { const p = list[i]; if (p.y === null) continue; const x = w - (T - p.t) * pps; if (x < left - 5 || x > w + 5) continue; g.drawImage(dot, x - 4.5, p.y - 4.5); }
        g.font = '10px Arial'; g.textBaseline = 'middle'; g.fillStyle = '#000a';
        const lab = [];
        for (let i = i0; i < list.length; i++) {
            const p = list[i]; if (!p.show || p.y === null) continue; const x = w - (T - p.t) * pps; if (x < left - 90 || x > w) continue;
            if (this.hud.some(r => x + 3 < r[2] && x + 3 + p.tw > r[0] && p.y - 7 < r[3] && p.y + 7 > r[1])) continue; // not over the HUD text (the dot stays)
            g.fillRect(x + 3, p.y - 6, p.tw, 12); lab.push(p, x);
        }
        g.fillStyle = '#fff'; for (let k = 0; k < lab.length; k += 2) this.label(g, lab[k].txt, lab[k + 1] + 6, lab[k].y, 'left');
        g.restore();
    }
    // Frequency grid and labels (static; drawn after the image, never copied into the scrolling pixels). Unzoomed: the original ticks.
    drawFreqGrid(g, line, txt, w, left, ph, n, nyquist, binCount, minHz) {
        const [u0, u1] = this.zoomRange(), L = u1 - u0, lin = this.scale === 'linear', fmin = this.fz ? this.fz[0] : 0, fmax = this.fz ? this.fz[1] : nyquist;
        const hzLabel = hz => hz >= 1000 ? +(hz / 1000).toFixed(2) + ' kHz' : +hz.toFixed(1) + ' Hz';
        const nv = this.vis(n), c0 = this.chFirst(n), cw = this.chColLeft(n), tx = cw + 3;
        for (let k = 0; k < nv; k++) {
            const ch = c0 + k, y0 = Math.floor(k * ph / nv), y1 = Math.floor((k + 1) * ph / nv), H = y1 - y0 - 1, yOf = hz => y1 - 1 - (this.uOfHz(hz) - u0) / L * H;
            g.strokeStyle = '#d5d5d5'; line(0, y0 + .5, w, y0 + .5); g.fillStyle = '#fff'; if (!cw) txt('CH ' + (ch + 1), 3, y0 + 8);
            if (lin) { // evenly spaced Hz labels at a step that leaves >= 32 px between them
                const steps = this.fz ? [.1, .2, .25, .5, 1, 2, 2.5, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 2500, 5000, 10000, 20000] : [10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 2500, 5000, 10000, 20000];
                const step = steps.find(s => s / (fmax - fmin) * H >= 32) || 20000;
                for (let k = Math.ceil(fmin / step - 1e-9), hz; (hz = k * step) <= fmax + 1e-9; k++) {
                    const y = yOf(hz); if (y < y0 + 18) continue;
                    if (hz) { g.strokeStyle = '#ffffff36'; line(left, y, w, y); }
                    g.fillStyle = '#ddd'; txt(hz ? hzLabel(hz) : '0 Hz', tx, hz ? Math.min(y, y1 - 7) : y1 - 7);
                }
                continue;
            }
            if (!this.fz) {
                for (const hz of [50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000]) {
                    if (hz < minHz || hz > nyquist) continue;
                    const y = y1 - 1 - Math.log(hz / minHz + 1) / Math.log(binCount) * (y1 - y0 - 1);
                    if (y < y0 + 18 || y > y1 - 4) continue;
                    g.strokeStyle = '#ffffff36'; line(left, y, w, y); g.fillStyle = '#ddd'; txt(hzLabel(hz), tx, y);
                }
                continue;
            }
            // zoomed log axis: 1-2-5 ticks first, then 1.5/3/4/6/7/8/9 where there is room (>= 26 px between labels)
            const cands = []; for (let e = -1; e <= 5; e++) { const b = Math.pow(10, e); for (const m of [1, 2, 5]) cands.push([b * m, 0]); for (const m of [1.5, 2.5, 3, 4, 6, 7, 8, 9]) cands.push([b * m, 1]); }
            cands.sort((p, q) => p[1] - q[1] || p[0] - q[0]);
            const placed = [];
            for (const [hz] of cands) {
                if (hz < Math.max(fmin, minHz) || hz > fmax) continue;
                const y = yOf(hz); if (y < y0 + 18 || y > y1 - 4 || placed.some(q => Math.abs(q - y) < 26)) continue;
                placed.push(y); g.strokeStyle = '#ffffff36'; line(left, y, w, y); g.fillStyle = '#ddd'; txt(hzLabel(hz), tx, y);
            }
        }
    }
    // Time grid and labels: x = w - (T - sec) * pps, the same continuous mapping as the image (fractional, never rounded); the step follows the zoom.
    // Amplitude grid (wave view): per visible channel band the lines of +1, +0.5, 0, -0.5 and -1 (zoomed: 1-2-5 steps that leave room).
    drawAmpGrid(g, line, txt, w, left, ph, n) {
        const [u0, u1] = this.zoomRange(), L = u1 - u0, full = !this.az, vLo = 2 * u0 - 1, vHi = 2 * u1 - 1;
        const nv = this.vis(n), c0 = this.chFirst(n), cw = this.chColLeft(n), tx = cw + 3, steps = [.01, .02, .05, .1, .2, .25, .5, 1];
        for (let k = 0; k < nv; k++) {
            const ch = c0 + k, y0 = Math.floor(k * ph / nv), y1 = Math.floor((k + 1) * ph / nv), H = y1 - y0 - 1, yOf = v => y1 - 1 - ((v + 1) / 2 - u0) / L * H;
            g.strokeStyle = '#d5d5d5'; line(0, y0 + .5, w, y0 + .5); g.fillStyle = '#fff'; if (!cw) txt('CH ' + (ch + 1), 3, y0 + 8);
            let vals = [1, .5, 0, -.5, -1];
            if (!full) { const st = steps.find(s => s / (vHi - vLo) * H >= 40) || 1; vals = []; for (let i = Math.ceil(vLo / st - 1e-9); i * st <= vHi + 1e-9; i++) vals.push(Math.round(i * st * 1e6) / 1e6); }
            for (const v of vals) {
                const y = yOf(v); if (y < y0 - .5 || y > y1 - .5) continue;
                g.strokeStyle = v ? '#ffffff36' : '#ffffff70'; line(left, y, w, y);
                g.fillStyle = '#ddd'; const s = (v > 0 ? '+' : v < 0 ? '-' : '') + +Math.abs(v).toFixed(3);
                if (y < y0 + 18) txt(s, tx + (cw ? 0 : this.width(g.font, 'CH ' + (ch + 1)) + 8), y0 + 8); else txt(s, tx, y > y1 - 7 ? y1 - 7 : y);
            }
        }
    }
    drawTimeGrid(g, w, left, ph, T, pps) {
        const start = T - this.span;
        if(this.display==='wave'&&this.span<1){
            const rate=this.waveRate(), per=Math.max(1,Math.ceil(90*rate/pps)), pow=10**Math.floor(Math.log10(per)), step=([1,2,5,10].find(v=>v*pow>=per)||10)*pow;
            const last=Math.floor(T*rate+1e-7), first=Math.max(0,Math.ceil(start*rate/step)*step);
            for(let i=first;i<=last;i+=step){const x=w+(i/rate-T)*pps;g.fillStyle='#ffffff36';g.fillRect(x-.5,0,1,ph);if(x>left+14&&x<w-15){g.fillStyle='#ddd';this.label(g,'#'+i,x,ph+12,'center');}}
            return;
        }
        const step = [.05, .1, .2, .5, 1, 2, 5, 10, 15, 30, 60, 120].find(s => s * pps >= 48) || 120;
        for (let k = Math.ceil(start / step - 1e-9); k * step <= T + 1e-9; k++) {
            const sec = k * step; if (sec < 0) continue;
            const x = w - (T - sec) * pps;
            g.fillStyle = '#ffffff36'; g.fillRect(x - .5, 0, 1, ph);
            if (x > left + 14 && x < w - 15) { g.fillStyle = '#ddd'; this.label(g, +sec.toFixed(2) + 's', x, ph + 12, 'center'); }
        }
    }
    // While zoomed: a thin playhead line (the playback position, when it is inside the view) and a small badge.
    drawZoomMarks(g, w, left, ph, pps, txt) {
        const vz = this.display === 'wave' ? this.az : this.fz; if (!vz && this.span === 10 && !this.off) return;
        if (this.off) { const xp = w - this.off * pps; if (xp > left && xp < w) { g.fillStyle = '#ffe066b0'; g.fillRect(xp - .5, 0, 1, ph); } }
        const hzs = hz => hz >= 1000 ? +(hz / 1000).toFixed(2) + ' kHz' : Math.round(hz) + ' Hz'; const amp = v => (v > 0 ? '+' : v < 0 ? '-' : '') + Math.abs(v).toFixed(2);
        g.font = '10px Arial'; g.fillStyle = '#ffe066';
        txt('view ' + (this.display==='wave'&&this.span<1 ? +(this.span*this.waveRate()).toPrecision(4)+' samples · '+(this.span*1000).toPrecision(4)+' ms' : +this.span.toFixed(1)+' s') + (this.off ? ' · ' + (this.off > 0 ? '+' : '−') + Math.abs(this.off).toFixed(1) + ' s' : '') + (this.display === 'wave' ? (this.az ? ' · amplitude ' + amp(2 * this.az[0] - 1) + ' to ' + amp(2 * this.az[1] - 1) : '') : (this.fz ? ' · ' + hzs(this.fz[0]) + '–' + hzs(this.fz[1]) : '')) + ' (double-click to reset)', left + 8, 40);
        g.font = '11px Arial';
    }
    width(font, s) { return hmpTextWidth(font, s); }
    // Sprite-drawn text with a fractional x (align 'left' or 'center'); skipped where it would collide with the HUD
    // text, like the other canvas text. Returns whether it was drawn.
    label(g, s, x, y, align) { const font = g.font, color = g.fillStyle, key = font + '|' + color + '|' + s; let e = hmpTextSprites.get(key); if (!e) {
        if (hmpTextSprites.size > 600) hmpTextSprites.clear();
        const fs = parseFloat(/(\d+(?:\.\d+)?)px/.exec(font)?.[1]) || 11, tw = hmpTextWidth(font, s), ch = 2 * Math.ceil(fs * .8) + 2, cv = document.createElement('canvas');
        cv.width = Math.ceil(tw) + 4; cv.height = ch;
        const sg = cv.getContext('2d'); sg.font = font; sg.fillStyle = color; sg.textBaseline = 'middle'; sg.fillText(s, 2, ch / 2);
        e = { cv, tw, ch }; hmpTextSprites.set(key, e);
    } const x0 = align === 'center' ? x - e.tw / 2 : x; if (this.hud.some(r => x0 < r[2] && x0 + e.tw > r[0] && y - 7 < r[3] && y + 7 > r[1]))
        return false; g.drawImage(e.cv, x0 - 2, y - e.ch / 2); return true; }
    // Draws the window ending at view time T. Returns false when nothing changed (paused and idle): the canvas then still
    // holds the previous picture and the overlays must not be drawn on top of it again.
    draw(T, rate = 44100, sig = '') {
        const c = this.canvas, g = this.g;
        if (!g)
            return false;
        if (!Number.isFinite(T))
            T = 0;
        this.tClock = T;
        T += this.off;
        this.Tv = T;
        this.nyq = (this.session?.rate || rate) / 2; if ((this.channels || 1) !== this.visN) { this.visN = this.channels || 1; this.visC = null; this.chOff = 0; } // new channel count: default bands
        const w = Math.max(1, c.clientWidth), h = Math.max(1, c.clientHeight), left = this.chColLeft(this.channels || 1) + this.gutLeft(w), bottom = 26, pw = w - left, ph = h - bottom;
        if (pw < 8 || ph < 16)
            return false;
        if (c.width !== w || c.height !== h || this.pw !== pw || this.ph !== ph) {
            c.width = w;
            c.height = h;
            this.layout(pw, ph);
        }
        if (this.zoomDirty) { this.zoomDirty = false; this.pps = pw / this.span; this.base = null; this.rowKey = ''; this.needReplay = true; this.lblDirty = true; }
        const hud = this.hud = this.hudRects(), hudSig = hud.map(r => r.map(Math.round)).join(';');
        if(this.sampleDetail()&&!this.waveRefineBusy&&this.waveSampleError&&performance.now()-(this.waveRefineAt||0)>=250)this.requestWaveRefine();
        if (!this.dirty && !this.queue.length && this.lastT === T && this.lastChannels === this.channels && this.lastHud === hudSig && this.lastSig === sig)
            return false;
        this.lastT = T;
        this.lastChannels = this.channels;
        this.lastHud = hudSig;
        this.lastSig = sig;
        this.dirty = false;
        const pps = this.pps, Tpx = T * pps, lo = Math.floor(Tpx - pw) - 2, hi = Math.ceil(Tpx) + Math.min(Math.ceil(pps * 1.5),Math.floor(pw/2)) + 4;
        if (this.base === null || lo < this.base || hi > this.base + this.BW)
            this.rebase(lo - Math.floor(pw/2));
        const precise=this.sampleDetail();
        if (this.needReplay && !precise) { // new origin or new axis scale: repaint every retained column
            this.needReplay = false;
            this.blank(0, this.BW);
            this.paintItems(this.hist, false);
        }
        if(!precise)this.paintQueue(); else {this.queue.length=0;this.prev=null;this.needReplay=true;}
        if (++this.trimTick % 90 === 0)
            this.trimHist(this.tClock);
        const n = this.channels || 1, nyquist = (this.session?.rate || rate) / 2, binCount = this.config.size / 2 + 1, minHz = nyquist / (binCount - 1);
        const txt = (s, x, y) => { const wd = hmpTextWidth(g.font, s); if (!hud.some(r => x < r[2] && x + wd > r[0] && y - 7 < r[3] && y + 7 > r[1])) g.fillText(s, x, y); };
        // The visible window: world pixel Tpx maps to the right edge, so world pixel p is at x = w - (Tpx - p),
        // blitted from the integer source column with the fractional remainder as a sub-pixel destination offset.
        const x0 = Tpx - pw, wl = Math.floor(x0);
        if(precise)this.drawSampleWave(g,w,left,ph,T,pps);else g.drawImage(this.buf, wl - this.base, 0, pw + 2, ph, left - (x0 - wl), 0, pw + 2, ph);
        g.fillStyle = '#080a12';
        g.fillRect(0, 0, left, h);
        g.fillRect(left, ph, pw, h - ph);
        g.font = '11px Arial';
        g.textBaseline = 'middle';
        g.lineWidth = 1;
        const line = (x1, y1, x2, y2) => { g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke(); };
        // Frequency grid and labels are static. Grid is drawn after the image, never copied into the scrolling pixels.
        if (this.display === 'wave') this.drawAmpGrid(g, line, txt, w, left, ph, n); else this.drawFreqGrid(g, line, txt, w, left, ph, n, nyquist, binCount, minHz);
        // Time grid and labels (follow the zoom), then peaks and the zoom marks.
        this.drawTimeGrid(g, w, left, ph, T, pps);
        { const ref = this.refFn ? +this.refFn() || 440 : 440; if (ref !== this.refHz) { this.refHz = ref; if (this.peakLabel === 'note') this.lblDirty = true; } }
        if (this.lblDirty) { this.lblDirty = false; this.layoutPeaks(T); }
        this.drawPeaks(g, w, left, pw, ph, T, pps);
        this.drawZoomMarks(g, w, left, ph, pps, txt);
        this.drawChBar(g, w, left, ph, txt);
        g.strokeStyle = '#bbb';
        line(left, 0, left, ph);
        line(left, ph, w, ph);
        g.fillStyle = '#fff';
        txt(this.display==='wave'&&this.span<1?'Sample #':'Time (s)', 3, ph + 12);
        return true;
    }
}
exports.Spectrogram = Spectrogram;

},"./stft.js":globalThis.__hmpModules["./stft.js"],"./web-midi.js":globalThis.__hmpModules["./web-midi.js"],"./recent.js":function(module,exports,require){
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.clearRecent = void 0;
exports.recentFiles = recentFiles;
exports.rememberFile = rememberFile;
const DB = 'hmp-web-files';
async function db() { return new Promise((resolve, reject) => { const r = indexedDB.open(DB, 1); r.onupgradeneeded = () => r.result.createObjectStore('recent', { keyPath: 'id' }); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); }); }
async function transaction(mode, fn) { const d = await db(); return new Promise((resolve, reject) => { const t = d.transaction('recent', mode), r = fn(t.objectStore('recent')); t.oncomplete = () => { d.close(); resolve(r?.result); }; t.onerror = () => { d.close(); reject(t.error); }; t.onabort = t.onerror; }); }
async function recentFiles() { return (await transaction('readonly', s => s.getAll())).sort((a, b) => b.time - a.time); }
async function rememberFile(file) { const id = `${file.name}:${file.size}:${file.lastModified}`; await transaction('readwrite', s => s.put({ id, file, time: Date.now() })); const all = await recentFiles(); for (const row of all.slice(10))
    await transaction('readwrite', s => s.delete(row.id)); return id; }
const clearRecent = () => transaction('readwrite', s => s.clear());
exports.clearRecent = clearRecent;

},"./audio-render.js":function(module,exports,require){
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.renderSong = renderSong;
const hmp_rules_js_1 = require("./hmp-rules.js");
const audio_fallback_js_1 = require("./audio-fallback.js");
const render_core_js_1 = require("./render-core.js");
async function renderSong(song, settings, rate = 44100, speed = 1, pitch = 0, reverse = false, master = true, channels = 1, signal) {
    signal?.throwIfAborted();
    if (!settings.font?.rawBuffer || channels === 2)
        return (0, audio_fallback_js_1.renderSong)(song, settings, rate, speed, pitch, reverse, master, channels, signal);
    const samples = song.clockRate === rate && speed === 1 ? song.events.map(e => e.sample) : (0, hmp_rules_js_1.sampleClock)(song.events, song.division, rate, speed), events = song.events.map((e, i) => ({ ...e, sample: samples[i] }));
    const length = Math.max(1, samples.at(-1) ?? Math.ceil(song.duration / speed * rate));
    if (length * 8 > 512 * 1024 * 1024)
        throw Error('PCM memory limit exceeded');
    const r = await embeddedFetch("wasm/core.wasm", { signal });
    if (!r.ok)
        throw Error('WASM loading failed');
    const wasm = await r.arrayBuffer();
    signal?.throwIfAborted();
    const active = [...new Set(song.events.filter(e => e.s < 240).map(e => e.ch))];
    const n = Math.min(hmpSynthThreads(), Math.max(1, active.length), Math.max(1, Math.floor(hmpSynthMemoryBudget() / (length * 8))));
    const groups = Array.from({ length: n }, () => []);
    active.forEach((ch, i) => groups[i % n].push(ch));
    const opts = { wasm, font: settings.font.rawBuffer, rate, length, speed, pitch, options: structuredClone(settings.options), tuning: settings.tuning, reference: settings.reference, autoTuning: settings.autoTuning, mirror: settings.mirror };
    const workers = [];
    let parts;
    try {
        parts = await Promise.all(groups.map(channels => { const data = { ...opts, channels, events: events.filter(e => channels.includes(e.ch) || e.meta === 89) }; if (typeof Worker === 'undefined')
            return (0, render_core_js_1.renderChannels)(data); return new Promise((resolve, reject) => { const w = makeWorker("render-worker.js"); workers.push(w); signal?.addEventListener('abort', () => { w.terminate(); reject(signal.reason); }, { once: true }); w.onerror = e => reject(Error(e.message)); w.onmessage = ({ data }) => { if (data.error)
            reject(Error(data.error));
        else if (data.result)
            resolve(data.result); }; w.postMessage(data); }); }));
    }
    finally {
        workers.forEach(w => w.terminate());
    }
    signal?.throwIfAborted();
    const audio = settings.ctx.createBuffer(1, length, rate), a = audio.getChannelData(0), gain = master ? settings.master.gain.value : 1;
    for (let i = 0; i < length; i++) {
        if ((i & 65535) === 0) {
            await new Promise(r => setTimeout(r, 0));
            signal?.throwIfAborted();
        }
        let v = 0;
        for (const p of parts)
            v += p[i];
        const raw = Math.max(-2147483648, Math.min(2147483647, Math.trunc(v * 2147483648)));
        a[reverse ? length - i - 1 : i] = Math.max(-1, Math.min(1, (raw >> 16) / 32768 * gain));
    }
    return audio;
}

},"./audio-fallback.js":function(module,exports,require){
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.renderSong = renderSong;
const synth_js_1 = require("./synth.js");
// Keep the rendered audio and the visual clock on the same source timeline.
async function renderSong(song, settings, rate = 44100, speed = 1, pitch = 0, reverse = false, master = true, channels = 2, signal) {
    signal?.throwIfAborted();
    const length = Math.max(1, Math.ceil(song.duration / speed * rate));
    if (length > rate * 60 * 20)
        throw Error('PCM conversion supports up to 20 minutes.');
    const ctx = new OfflineAudioContext(channels, length, rate), s = new synth_js_1.Synth(ctx);
    Object.assign(s, { font: settings.font, options: structuredClone(settings.options), tuning: settings.tuning, reference: settings.reference, autoTuning: settings.autoTuning });
    s.master.gain.value = master ? settings.master.gain.value : 1;
    for (const e of song.events)
        s.event(settings.mirror && [8, 9].includes(e.s >> 4) ? { ...e, a: 127 - e.a } : e, e.time / speed, pitch);
    const rendering = ctx.startRendering();
    let abort;
    const cancelled = new Promise((_, reject) => { abort = () => reject(signal.reason); signal?.addEventListener("abort", abort, { once: true }); });
    let audio;
    try {
        audio = await Promise.race([rendering, cancelled]);
        signal?.throwIfAborted();
    }
    finally {
        signal?.removeEventListener("abort", abort);
    }
    if (reverse)
        for (let i = 0; i < audio.numberOfChannels; i++)
            audio.getChannelData(i).reverse();
    return audio;
}

},"./synth.js":globalThis.__hmpModules["./synth.js"],"./extras.js":globalThis.__hmpModules["./extras.js"],"./tuning.js":globalThis.__hmpModules["./tuning.js"],"./render-core.js":globalThis.__hmpModules["./render-core.js"],"./sf2.js":globalThis.__hmpModules["./sf2.js"],"./midi.js":globalThis.__hmpModules["./midi.js"],"./player.js":globalThis.__hmpModules["./player.js"],"./video-pitch.js":globalThis.__hmpModules["./video-pitch.js"],"./media-noise.js":function(module,exports,require){
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.MediaNoise = exports.NoiseFFT = void 0;
exports.noiseModule = noiseModule;
const media_eq_js_1 = require("./media-eq.js");
// Local, non-destructive broadband noise suppression. The STFT uses a WASM FFT;
// the sqrt-Hann 50% overlap provides unity reconstruction in bypass.
const strength = x => Math.max(0, Math.min(100, Number(x) || 0)) / 100;
let modulePromise;
function noiseModule() { return modulePromise ??= (async () => { try {
    return await WebAssembly.compile(await (await embeddedFetch('wasm/noise.wasm')).arrayBuffer());
}
catch (e) {
    modulePromise = null;
    throw e;
} })(); }
class NoiseFFT {
    constructor(module, n) { this.n = n; this.x = new WebAssembly.Instance(module).exports; let at = Number(this.x.__heap_base.value); const alloc = count => { const p = at; at += count * 4; return p; }; this.r = alloc(n); this.i = alloc(n); this.c = alloc(n / 2); this.s = alloc(n / 2); this.b = alloc(n); const extra = at - this.x.memory.buffer.byteLength; if (extra > 0)
        this.x.memory.grow(Math.ceil(extra / 65536)); const mem = this.x.memory.buffer; this.re = new Float32Array(mem, this.r, n); this.im = new Float32Array(mem, this.i, n); const cs = new Float32Array(mem, this.c, n / 2), sn = new Float32Array(mem, this.s, n / 2), rev = new Uint32Array(mem, this.b, n); for (let i = 0, j = 0; i < n; i++) {
        rev[i] = j;
        if (i < n / 2) {
            cs[i] = Math.cos(2 * Math.PI * i / n);
            sn[i] = -Math.sin(2 * Math.PI * i / n);
        }
        let bit = n >> 1;
        while (bit && (j & bit)) {
            j ^= bit;
            bit >>= 1;
        }
        j ^= bit;
    } }
    transform(inverse = false) { this.x.noise_fft(this.r, this.i, this.c, this.s, this.b, this.n, +inverse); }
}
exports.NoiseFFT = NoiseFFT;
class MediaNoise {
    constructor(engine, module, amount = 0, points = []) { this.engine = engine; this.total = engine.total; this.cursor = 0; this.amount = strength(amount); this.n = engine.rate >= 88200 ? 8192 : 4096; this.h = this.n / 2; this.fft = new NoiseFFT(module, this.n); this.window = Float32Array.from({ length: this.n }, (_, i) => Math.sin(Math.PI * (i + .5) / this.n)); this.previous = engine.channels.map(() => new Float32Array(this.h)); this.overlap = engine.channels.map(() => new Float32Array(this.h)); this.gains = engine.channels.map(() => new Float32Array(this.h + 1).fill(1)); this.block = null; this.offset = 0; this.primed = false; this.setEQ(points); }
    set(value) { this.amount = strength(value); }
    setEQ(points) { this.eqActive = points.some(p => Math.abs(p.db) > 1e-8); this.eq = this.eqActive ? (0, media_eq_js_1.eqBins)(points, this.n, this.engine.rate) : null; }
    // Estimate a quiet broadband spectrum from at most 48 distributed windows.
    // A local frequency median limits removal of narrow musical harmonic peaks.
    profile() { const { n, h, fft, window, engine } = this, frames = 48, span = Math.max(0, engine.channels[0].length - 1 - (n - 1) * engine.pitch); return engine.channels.map((_, ch) => { const spectra = Array.from({ length: frames }, () => new Float32Array(h + 1)); for (let f = 0; f < frames; f++) {
        const start = Math.floor(span * f / (frames - 1));
        for (let i = 0; i < n; i++)
            fft.re[i] = engine.sample(ch, start + i * engine.pitch) * window[i];
        fft.im.fill(0);
        fft.transform();
        for (let k = 0; k <= h; k++)
            spectra[f][k] = fft.re[k] ** 2 + fft.im[k] ** 2;
    } const quiet = new Float32Array(h + 1), vals = new Float32Array(frames); for (let k = 0; k <= h; k++) {
        for (let f = 0; f < frames; f++)
            vals[f] = spectra[f][k];
        vals.sort();
        quiet[k] = vals[Math.floor((frames - 1) * .2)] * 3.5;
    } const floor = new Float32Array(h + 1); for (let k = 0; k <= h; k++) {
        const v = [];
        for (let j = Math.max(0, k - 4); j <= Math.min(h, k + 4); j++)
            v.push(quiet[j]);
        v.sort((a, b) => a - b);
        floor[k] = Math.min(quiet[k], v[v.length >> 1] * 1.8);
    } return floor; }); }
    step() { const { n, h, fft, window, engine } = this; const data = engine.read(h), result = engine.channels.map(() => new Float32Array(h)); if (this.amount && !this.floor)
        this.floor = this.profile(); for (let ch = 0; ch < data.length; ch++) {
        const next = data[ch], prev = this.previous[ch], tail = this.overlap[ch], out = result[ch], gain = this.gains[ch];
        for (let i = 0; i < h; i++) {
            fft.re[i] = prev[i] * window[i];
            fft.re[i + h] = (next[i] || 0) * window[i + h];
        }
        if (this.amount || this.eqActive) {
            fft.im.fill(0);
            fft.transform();
            const floor = this.floor?.[ch];
            for (let k = 0; k <= h; k++) {
                let g = 1;
                if (this.amount) {
                    const p = fft.re[k] ** 2 + fft.im[k] ** 2;
                    const target = Math.sqrt(Math.max(.025, 1 - 1.8 * floor[k] / Math.max(p, 1e-12)));
                    const wet = 1 - this.amount * (1 - target);
                    g = gain[k] = .25 * gain[k] + .75 * wet;
                }
                else
                    gain[k] = 1;
                g *= this.eq?.[k] ?? 1;
                fft.re[k] *= g;
                fft.im[k] *= g;
                if (k && k < h) {
                    fft.re[n - k] *= g;
                    fft.im[n - k] *= g;
                }
            }
            fft.transform(true);
        }
        else
            gain.fill(1);
        for (let i = 0; i < h; i++) {
            out[i] = tail[i] + fft.re[i] * window[i];
            tail[i] = fft.re[i + h] * window[i + h];
            prev[i] = next[i] || 0;
        }
    } return result; }
    read(count) { count = Math.max(0, Math.min(count, this.total - this.cursor)); const out = this.engine.channels.map(() => new Float32Array(count)); if (!count)
        return out; if (!this.primed) {
        this.step();
        this.primed = true;
    } let done = 0; while (done < count) {
        if (!this.block || this.offset === this.h) {
            this.block = this.step();
            this.offset = 0;
        }
        const n = Math.min(count - done, this.h - this.offset);
        for (let ch = 0; ch < out.length; ch++)
            out[ch].set(this.block[ch].subarray(this.offset, this.offset + n), done);
        done += n;
        this.offset += n;
        this.cursor += n;
    } return out; }
}
exports.MediaNoise = MediaNoise;

},"./media-effects.js":globalThis.__hmpModules["./media-effects.js"],"./media-balance.js":function(module,exports,require){
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.createMediaBalance = createMediaBalance;
// Linear stereo balance: attenuate only the opposite channel, preserving stereo separation.
function createMediaBalance(ctx, destination, initial = 0) {
    const input = ctx.createGain();
    input.channelCount = 2;
    input.channelCountMode = 'explicit';
    input.channelInterpretation = 'speakers';
    const split = ctx.createChannelSplitter(2), merge = ctx.createChannelMerger(2), left = ctx.createGain(), right = ctx.createGain();
    input.connect(split);
    split.connect(left, 0);
    split.connect(right, 1);
    left.connect(merge, 0, 0);
    right.connect(merge, 0, 1);
    merge.connect(destination);
    const set = value => { const v = Math.max(-100, Math.min(100, Number(value) || 0)) / 100; left.gain.value = 1 - Math.max(0, v); right.gain.value = 1 + Math.min(0, v); };
    set(initial);
    return { input, left: left.gain, right: right.gain, set, close() { for (const node of [input, split, left, right, merge])
            node.disconnect(); } };
}

},"./external-stream.js":function(module,exports,require){
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.ExternalStream = void 0;
const mev_client_js_1 = require("./mev-client.js");
const mev_cache_js_1 = require("./mev-cache.js");
// At most one bounded batch and one request; never materialize the full MEV file.
class ExternalStream {
    constructor(synth, output, send, onerror = () => { }, progress = () => { }) { Object.assign(this, { synth, output, send, onerror, progress }); this.closed = false; this.pending = true; this.remaining = 1; this.records = null; this.index = 0; this.nextTime = Infinity; this.next = Infinity; this.event = { s: 0, ch: 0, a: 0, b: 0 }; this.k = 12; this.block = -1; this.drop = -1; }
    async init(song, position, speed, rate) { this.position = position; this.speed = speed; this.duration = song.duration; const response = await embeddedFetch("wasm/core.wasm"); if (!response.ok)
        throw Error('WASM loading failed'); const wasm = await response.arrayBuffer(); if (this.closed)
        return; this.client = new mev_client_js_1.MevClient(makeWorker("large-midi-worker.js")); const packed = await (0, mev_cache_js_1.getPackedMev)(song, wasm); const result = await this.client.request('externalInit', { packed, position, rate }, p => this.progress(p.progress)); if (this.closed)
        return; this.state = result.state; this.nextTime = result.nextTime; this.pending = false; }
    get elapsed() { return this.started ? Math.max(0, Math.min(this.next, this.synth.ctx.currentTime) - this.anchor) : 0; }
    get time() { return this.position + this.elapsed * this.speed; }
    dispatch(w, silent = false) { const e = this.event; e.s = w & 255; e.ch = e.s & 15; e.a = w >> 8 & 127; e.b = w >> 16 & 127; this.send(e, this.synth.ctx.currentTime, silent); }
    start(anchor) { this.anchor = anchor; this.next = anchor + (this.duration - this.position) / this.speed; this.started = true; if (this.position > 0)
        for (const w of this.state)
            this.dispatch(w, true); this.state = null; this.pump(); }
    pump() {
        if (this.closed || !this.started)
            return;
        const now = this.synth.ctx.currentTime;
        if (now < this.anchor)
            return;
        const start = performance.now();
        while (this.records && this.index < this.records.length) {
            const t = this.records[this.index], w = this.records[this.index + 1];
            if (t > this.time)
                break;
            if (t !== this.block) {
                this.block = t;
                this.k = 12;
            }
            this.index += 2;
            if (t !== this.drop) {
                this.dispatch(w);
                if (++this.k === 16) {
                    this.k = 0;
                    let j = this.index;
                    while (j < this.records.length && this.records[j] === t)
                        j += 2;
                    const next = j < this.records.length ? this.records[j] : this.nextTime === t ? t + .01 : this.nextTime;
                    const late = (this.time - next) / this.speed;
                    if (late > .002 || (late > 0 && !((w & 255) <= 159 && (w >> 16 & 127) < 60))) {
                        this.drop = t;
                        this.output.allNotesOff();
                    }
                }
            }
            if (performance.now() - start > 4)
                return;
        }
        if (this.records && this.index < this.records.length)
            return;
        this.records = null;
        this.index = 0;
        if (this.nextTime === Infinity && !this.pending) {
            this.remaining = 0;
            return;
        }
        if (this.pending)
            return;
        const end = Math.min(this.duration + .02, this.time + .25 * this.speed);
        if (this.nextTime > end)
            return;
        this.pending = true;
        this.client.request('externalPull', { end, limit: 8192 }).then(r => { if (this.closed)
            return; this.records = r.result; this.nextTime = r.nextTime; this.pending = false; }).catch(e => { if (!this.closed) {
            this.close();
            this.onerror(e);
        } });
    }
    close() { if (this.closed)
        return; this.closed = true; this.client?.close(); this.records = null; this.state = null; }
}
exports.ExternalStream = ExternalStream;

},"./media-stretch.js":globalThis.__hmpModules["./media-stretch.js"],"./realtime.js":function(module,exports,require){
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.RealtimeMev = void 0;
const mev_client_js_1 = require("./mev-client.js");
// Bounded PCM chunks, generated from packed MEV by a persistent WASM voice engine.
class RealtimeMev {
    constructor(synth, onerror = () => { }) { this.synth = synth; this.onerror = onerror; this.sources = new Set(); this.closed = false; this.next = 0; this.pending = null; this.remaining = 0; this.chunkSeconds = .12; this.bufferSeconds = .48; this.underruns = 0; }
    async init(song, position, speed, pitch, rate) { this.rate = rate; this.speed = speed; const response = await embeddedFetch("wasm/core.wasm"); if (!response.ok)
        throw Error('WASM loading failed'); const wasm = await response.arrayBuffer(); if (this.closed)
        return; const channels = [...new Set(song.events.filter(e => e.s >= 128 && e.s < 240).map(e => e.ch))]; this.client = new mev_client_js_1.MevClient(makeWorker("realtime-worker.js")); const data = await this.client.request('load', { wasm, font: this.synth.font.rawBuffer, events: song.events, channels, rate, speed, pitch, position, duration: song.duration, options: structuredClone(this.synth.options), tuning: this.synth.tuning, reference: this.synth.reference, autoTuning: this.synth.autoTuning, mirror: this.synth.mirror }); this.remaining = data.remaining; this.first = await this.chunk(); }
    async chunk() { if (!this.remaining || this.closed)
        return null; const data = await this.client.request('chunk', { length: Math.ceil(this.rate * this.chunkSeconds) }); this.remaining = data.remaining; return data.result; }
    start(anchor) { this.next = anchor; this.anchor = anchor; this.enqueue(this.first); this.first = null; this.pump(); }
    enqueue(samples) { if (this.closed || !samples?.length)
        return; const ctx = this.synth.ctx; if (this.next < ctx.currentTime) {
        const gap = ctx.currentTime + .02 - this.next;
        this.next += gap;
        this.anchor += gap;
        this.underruns++;
    } const buffer = ctx.createBuffer(1, samples.length, this.rate); buffer.getChannelData(0).set(samples); const src = ctx.createBufferSource(); src.buffer = buffer; src.connect(this.synth.master); this.sources.add(src); src.onended = () => { this.sources.delete(src); src.disconnect(); }; src.start(this.next); this.next += buffer.duration; }
    pump() { if (this.closed || this.pending || !this.remaining || this.next - this.synth.ctx.currentTime >= this.bufferSeconds)
        return; const req = this.chunk(); this.pending = req; req.then(samples => this.enqueue(samples)).catch(e => { if (!this.closed)
        this.onerror(e); }).finally(() => { if (this.pending === req)
        this.pending = null; if (!this.closed)
        this.pump(); }); }
    get elapsed() { return Math.max(0, Math.min(this.next, this.synth.ctx.currentTime) - this.anchor); }
    close() { this.closed = true; this.client?.close(); for (const src of this.sources) {
        try {
            src.stop();
            src.disconnect();
        }
        catch { }
    } this.sources.clear(); }
}
exports.RealtimeMev = RealtimeMev;

},"./view.js":globalThis.__hmpModules["./view.js"],"./midi-devices.js":function(module,exports,require){
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.describeMidiOutputs = describeMidiOutputs;
exports.requestMidiDevices = requestMidiDevices;
// Permission and port enumeration are separate operations.
function describeMidiOutputs(access) { return Array.from(access.outputs.values()).filter(p => p.state !== 'disconnected').map(p => ({ id: p.id, name: p.name || p.manufacturer || p.id })); }
async function requestMidiDevices(nav, secure) { if (!secure)
    throw Error('Use HTTPS or localhost.'); if (typeof nav.requestMIDIAccess !== 'function')
    throw Error('Web MIDI API unavailable. Check browser settings and HTTPS.'); return nav.requestMIDIAccess({ sysex: false }); }

},"./ort-local.js":function(module,exports,require){
const runtimeNames={native:["ort.webgpu.min.mjs","ort-wasm-simd-threaded.asyncify.mjs","ort-wasm-simd-threaded.asyncify.wasm"],jsep:["ort.all.min.mjs","ort-wasm-simd-threaded.jsep.mjs","ort-wasm-simd-threaded.jsep.wasm"]};
const saved=new Map(),pending=new Map();
// ONNX Runtime Web 1.23.2 static files (hmpweb/ort/), no longer embedded in the HTML.
const ORT_SHA256={"ort.webgpu.min.mjs":"8ae8f1340dd86f8aaa5acc0fd5ec2f42ae874ffd7c9cd804281b73fd177c9864","ort-wasm-simd-threaded.asyncify.mjs":"249b4dc791f081d33bd11760bfd669fe85f97289e679bbeb291b874272125dff","ort-wasm-simd-threaded.asyncify.wasm":"babec0bbddb6d3082623b99b7e1391b75e0729bcca076ff8424d7753af97fada","ort.all.min.mjs":"beb21a31851e20bef9f0f329e5dec5429d123193005f81857e5aadb60181e6df","ort-wasm-simd-threaded.jsep.mjs":"c7b70c8003f077c62849e15275d0b1f1d1cf1a6dfc63b967400567c7224bfdbe","ort-wasm-simd-threaded.jsep.wasm":"ac0d8f1cfbf2732420ad78a86072b8507253c63885a61c3fd640b3055256d31d"};
exports.getLocalOrt=async function(signal,mode="native"){if(saved.has(mode))return saved.get(mode);if(pending.has(mode))return pending.get(mode);const job=(async()=>{
 signal?.throwIfAborted();const loaded={};for(const n of runtimeNames[mode]){let r;try{r=await (globalThis.hmpFetchAsset?hmpFetchAsset('ort/'+n,{signal}):fetch(hmpAssetUrl('ort/'+n),{signal}));}catch(e){signal?.throwIfAborted();throw Error('ONNX Runtime file could not be loaded: ort/'+n+(location.protocol==='file:'?' (open HMP from a web server)':''));}if(!r.ok)throw Error('ONNX Runtime file missing: ort/'+n+' (HTTP '+r.status+')');const buf=await r.arrayBuffer();signal?.throwIfAborted();const verified=await hmpVerifiedRuntimeBytes(buf,ORT_SHA256[n],n.endsWith('.mjs'),'ONNX Runtime file ort/'+n);signal?.throwIfAborted();loaded[n]=new File([verified],n);}saved.set(mode,loaded);return loaded;
 })();pending.set(mode,job);try{return await job;}finally{pending.delete(mode);}};
},"./ort-worker-local.js":function(module,exports,require){async function loadLocalOrt(files){
 const names=["ort.wasm.min.mjs","ort-wasm-simd-threaded.mjs","ort-wasm-simd-threaded.wasm"];
 if(!files||names.some(n=>!(files[n] instanceof Blob)))throw Error('Missing local ONNX Runtime Web 1.23.2 files.');
 const wasm=await files[names[2]].arrayBuffer();if(new DataView(wasm).getUint32(0,true)!==0x6d736100)throw Error('Invalid local WASM runtime');
 const urls=[];const url=(file,type)=>{const u=URL.createObjectURL(new Blob([file],{type}));urls.push(u);return u;};
 try{const entry=url(files[names[0]],'text/javascript'), glue=url(files[names[1]],'text/javascript');const ort=await import(entry);if(!ort.env?.wasm||!ort.InferenceSession)throw Error('Invalid ONNX Runtime Web module');const version=ort.env.versions?.web;if(version&&version!=='1.23.2')throw Error('ONNX Runtime Web version mismatch: '+version);ort.env.logLevel='error';ort.env.wasm.numThreads=1;ort.env.wasm.proxy=false;ort.env.wasm.wasmPaths={mjs:glue,wasm:url(files[names[2]],'application/wasm')};return {ort,dispose:()=>urls.forEach(u=>URL.revokeObjectURL(u))};}catch(e){urls.forEach(u=>URL.revokeObjectURL(u));throw e;}
};exports.loadLocalOrt=loadLocalOrt;}};const cache={};function require(n){if(cache[n])return cache[n].exports;const m=cache[n]={exports:{}};modules[n](m,m.exports,require);return m.exports}return require("./app.js")})()).then(app=>{if(!pendingFiles)status(globalThis.hmpCoiNotice?'Ready — please choose the file again':'Ready — Open a media file');return app}).catch(e=>{failed=e;status('Media Player startup failed: '+(e.message||e)+' — check browser compatibility.');return null});
 let pendingFiles=0;
 const openSelected=(selected,openNow,extra)=>{
  selected=selected.filter(f=>!hmpIsBlockedOpenFile(f));
  if(!selected.length)return;
  if(openNow)globalThis.hmpFirstRun?.noteFile(selected[0]);pendingFiles++;const loadingText='Loading '+selected.map(f=>f.name).join(', ')+' …';status(loadingText);
  // Wait at most 3 s for the previous open: a newer load cancels an older one, so a load that never settles cannot block every later open.
  const previous=pending;pending=(async()=>{await Promise.race([previous,new Promise(r=>setTimeout(r,3000))]);const app=await ready;if(!app)throw failed||Error('Media Player startup failed');await app.files(selected,{open:openNow,...extra})})().catch(e=>status(e?.hmpFriendly?e.message:(globalThis.hmpMidiOpenMessage?.(e,selected)||'Error: '+(e.message||e)))).finally(()=>{pendingFiles--;if($('file-status').textContent===loadingText)status('Added to playlist: '+selected.map(f=>f.name).join(', '));});
 };
for(const id of ['midi','sf'])$(id).addEventListener('change',e=>{const selected=Array.from(e.target.files||[]);if(!selected.length)return;const task=openSelected(selected,e.target.id==='midi');Promise.resolve(task).finally(()=>{e.target.value='';});});
 $('midi').addEventListener('click',e=>{if(!hmpCanPick())return;e.preventDefault();hmpPickFiles({id:'hmp-open',multiple:true,types:HMP_OPEN_TYPES}).then(list=>{if(list?.length)openSelected(list,true);});});
 /* ---- Tools shell (File > Tools): menu items and stub dialogs now; recording logic comes later.
     * key:             short tool name, e.g. 'rec-audio'. The shell owns the menu item #tool-<key>
     *                   (data-tool="<key>") and the dialog #dlg-<key>.
     * register(key, { open(dialog), close(dialog) }) -> true
     *                   open(dialog) runs after the shell opened the dialog: enable the buttons, hide the .tool-stub line.
     *                   close(dialog) runs once per open, when the dialog closes (Close, ×, Escape) or on
     *                   pagehide, whichever comes first: stop recordings and streams there.
     *                   Without a handler the dialog shows its stub line ("This tool is not available yet.").
     *                   A second register() for the same key replaces the first.
     * open(key)  -> true if the dialog exists (menus close first); false otherwise.
     * list()     -> [{ key, dialog, registered }] for every known key (booleans).
     * openFile(file) -> gives a File to the app exactly like the Open button (openSelected(files, true)).
     *                   Returns a Promise that settles when that load has finished. The file needs a .name.
     * Shortcuts: while any dialog is open the global key handler is off, so typing in a tool dialog is safe.
     */
    // Mount existing recording settings in one host dialog, preserving stable IDs and lifecycle hooks.
    const recordingHost = document.getElementById('dlg-recording');
    const recordingPanels = document.getElementById('recording-panels');
    const recordingChooser = document.getElementById('recording-chooser');
    let recordingActive = '';
    for (const key of ['rec-audio', 'rec-video', 'photo']) {
        const panel = document.getElementById('dlg-' + key);
        panel.hidden = true;
        recordingPanels.append(panel);
        Object.defineProperty(panel, 'open', { configurable: true, get: () => recordingHost.open });
        panel.showModal = () => {
            recordingActive = key;
            recordingChooser.hidden = true;
            for (const p of recordingPanels.children) p.hidden = p !== panel;
            if (!recordingHost.open) recordingHost.showModal();
        };
        panel.close = () => { if (recordingHost.open) recordingHost.close(); };
    }
    const hmpToolKeys = ['rec-audio', 'rec-video', 'photo', 'recording'];
    const hmpToolHandlers = new Map();
    const hmpToolSession = new Set(); // keys opened by the shell and not yet closed
    const hmpToolDialog = key => key === 'recording' ? recordingHost : document.getElementById('dlg-' + key);
    const hmpToolCall = (key, which, dialog) => {
        const h = hmpToolHandlers.get(key);
        if (typeof h?.[which] !== 'function') return;
        try { h[which](dialog); } catch (e) { console.error('[hmpTools] ' + which + ' failed for ' + key, e); }
    };
    // Finalize exactly once before the host closes. Native close events are queued, so the
    // fallback ignores stale events after an immediate reopen. Module close hooks are routed
    // only to the active section; the section close event is its sole UI cleanup signal.
    const endRecordingSession = () => {
        const key = recordingActive;
        if (!key) return;
        recordingActive = '';
        const owned = hmpToolSession.delete(key);
        recordingChooser.hidden = false;
        for (const p of recordingPanels.children) p.hidden = true;
        if (owned) document.getElementById('dlg-' + key)?.dispatchEvent(new Event('close'));
    };
    const nativeRecordingClose = recordingHost.close.bind(recordingHost);
    recordingHost.close = function(returnValue) {
        endRecordingSession();
        return nativeRecordingClose(returnValue);
    };
    recordingHost.addEventListener('cancel', endRecordingSession);
    recordingHost.addEventListener('close', () => {
        if (!recordingHost.open) endRecordingSession();
    });
    const hmpCloseMenus = () => { for (const m of document.querySelectorAll('.menu')) m.open = false; };
    globalThis.hmpTools = {
        register(key, handlers) {
            if (typeof key !== 'string' || !key || !handlers) return false;
            if (typeof handlers.open !== 'function' && typeof handlers.close !== 'function') return false;
            hmpToolHandlers.set(key, handlers);
            for (const s of document.getElementById('dlg-' + key)?.querySelectorAll('.tool-stub') ?? []) s.hidden = true;
            if (!hmpToolKeys.includes(key)) hmpToolKeys.push(key);
            return true;
        },
        list() {
            return hmpToolKeys.map(key => ({ key, dialog: hmpToolDialog(key) instanceof HTMLDialogElement || ['rec-audio', 'rec-video', 'photo'].includes(key), registered: hmpToolHandlers.has(key) }));
        },
        open(key) {
            const dialog = hmpToolDialog(key);
            if (!(dialog instanceof HTMLDialogElement) && !['rec-audio', 'rec-video', 'photo'].includes(key)) return false;
            hmpCloseMenus();
            if (['rec-audio', 'rec-video', 'photo'].includes(key)) {
                recordingActive = key;
                dialog.showModal();
                hmpToolSession.add(key);
                hmpToolCall(key, 'open', dialog);
                return true;
            }
            if (!dialog.open) {
                if (key === 'recording') {
                    recordingActive = '';
                    recordingChooser.hidden = false;
                    for (const p of recordingPanels.children) p.hidden = true;
                    dialog.showModal();
                } else {
                    if (key === 'media-editor' || key === 'audio-editor' || key === 'score-editor') {
                        // the editors are normal panels (not modal); only one tool editor at a time: close the other first (it asks about unsaved edits)
                        const other = ['media-editor', 'audio-editor', 'score-editor'].find(k => k !== key && hmpToolDialog(k)?.open);
                        if (other) { hmpTools.close(other).then(ok => { if (ok) hmpTools.open(key); }); return true; }
                        dialog.show();
                    } else dialog.showModal();
                    hmpToolSession.add(key);
                    hmpToolCall(key, 'open', dialog);
                }
            }
            return true;
        },
        openFile(file, extra) {
            if (!(file && typeof file.name === 'string')) return Promise.reject(new TypeError('hmpTools.openFile needs a File'));
            openSelected([file], true, extra);
            return pending;
        },
        async close(key, options = {}) {
            const dialog = hmpToolDialog(key);
            if (!(dialog instanceof HTMLDialogElement)) return false;
            const handler = hmpToolHandlers.get(key);
            if (typeof handler?.beforeClose === 'function' && await handler.beforeClose(dialog, options) === false) return false;
            if (hmpToolSession.delete(key)) hmpToolCall(key, 'close', dialog);
            if (dialog.open) dialog.close();
            if (key === 'media-editor' || key === 'recording') document.querySelector('details.menu > summary')?.focus(); // keep keyboard users in the menu bar, not on the page body
            return true;
        },
    };
    // Narrow bridge for the score editor: whole-score playback goes through the normal MIDI file path; one-note preview uses the app synth.
    let appHookObj = null; ready.then(a => { appHookObj = a?.scoreBridge || null; });
    const appHook = () => appHookObj;
    globalThis.hmpMidiBridge = {
        // Load the MIDI exactly like the Open button, then press the real transport Play (it waits for the SoundFont and prepares external MIDI output; calling player.play() directly skipped that and never started).
        playBytes(bytes, name) {
            const f = new File([bytes], name || 'score.mid', { type: 'audio/midi' });
            return hmpTools.openFile(f, { internal: true }).then(async () => {
                const h = (await ready)?.scoreBridge; if (!h || !h.player.song) return false;
                if (h.busy()) return true;
                try { await h.unlockAudio(); } catch {} // create/resume the live AudioContext first: without a trusted click (autoplay/automation) transport Play would resume the offline context and fail
                await h.press(); return h.busy();
            });
        },
        // Position in seconds of the loaded MIDI and whether it is sounding (the score panel follows it with a cursor).
        position() { try { const h = appHook(); return h ? { t: h.player.time || 0, playing: h.busy(), dur: h.player.song?.duration || 0 } : { t: 0, playing: false, dur: 0 }; } catch { return { t: 0, playing: false, dur: 0 }; } },
        pause() { try { appHook()?.player.pause(); } catch {} },
        release() { try { const h = appHook(); if (h) { h.player.pause(); h.release(); } } catch {} },
        previewNote(midi, program = 0, ms = 450, vel = 90, channel = 15, cents = 0) {
            try {
                const h = appHook(); if (!h || h.busy()) return false;
                h.unlockAudio().then(() => {
                    const ch = channel === 9 ? 9 : 15, t = h.synth.ctx.currentTime + 0.02; // drums use channel 10 (index 9), everything else the spare channel 16
                    if (ch !== 9) h.synth.event({ ch, s: 0xC0 | ch, a: program, b: 0 }, t);
                    const bend = Math.max(0, Math.min(16383, 8192 + Math.round((+cents || 0) / 200 * 8192))); // quarter tones: pitch bend, range +-2 semitones
                    if (ch !== 9 && bend !== 8192) h.synth.event({ ch, s: 0xE0 | ch, a: bend & 127, b: bend >> 7 }, t);
                    h.synth.event({ ch, s: 0x90 | ch, a: midi, b: vel }, t);
                    h.synth.event({ ch, s: 0x80 | ch, a: midi, b: 0 }, t + ms / 1000);
                    if (ch !== 9 && bend !== 8192) h.synth.event({ ch, s: 0xE0 | ch, a: 0, b: 64 }, t + ms / 1000 + 0.01);
                }).catch(() => {});
                return true;
            } catch { return false; }
        },
        stop() { try { const h = appHook(); if (h) { h.player.pause(); h.player.seek(h.restart()); } } catch {} },
        // Score audio export (offline, bounded memory, does not touch the loaded song). See hmpScoreRenderPcm.
        async renderPcm(o) { const h = (await ready)?.scoreBridge; if (!h) throw Error('The sound engine is not ready yet. Try again in a moment.'); return h.renderPcm(o); },
        // WAV -> MP3 through the same FFmpeg Save As path. Ogg is not available: it throws a friendly message and the exporter falls back to WAV.
        async encodeAudio(wav, fmt) {
            if (fmt !== 'mp3' || typeof globalThis.hmpConvertForEditor !== 'function') throw Error(fmt === 'ogg' ? 'OGG is not available here; a WAV file is made instead.' : 'MP3 is not available here; a WAV file is made instead.');
            return globalThis.hmpConvertForEditor(new File([wav], 'score.wav', { type: 'audio/wav' }), 'audio', 'mp3', new AbortController().signal, () => { }, {});
        },
    };
    for (const b of document.querySelectorAll('[data-recording-tool]'))
        b.addEventListener('click', () => hmpTools.open(b.dataset.recordingTool));
    for (const b of document.querySelectorAll('[data-tool]')) b.addEventListener('click', () => hmpTools.open(b.dataset.tool));
    $('save-lrc').addEventListener('click', hmpCloseMenus);
    // One session per shell open: close(dialog) runs once, when the dialog closes or on pagehide, whichever is first.
    // 'close' is queued as a task, so an event for a dialog that was opened again in the meantime is ignored.
    document.addEventListener('close', e => { const id = e.target?.id || ''; if (!id.startsWith('dlg-') || e.target.open) return; const key = id.slice(4); if (hmpToolSession.delete(key)) hmpToolCall(key, 'close', e.target); }, true);
    window.addEventListener('pagehide', () => { for (const key of [...hmpToolSession]) { hmpToolSession.delete(key); const dialog = hmpToolDialog(key); if (dialog) hmpToolCall(key, 'close', dialog); } });
    window.addEventListener('unhandledrejection',e=>{if(e.reason?.name==='AbortError')return;status(e.reason?.hmpFriendly?e.reason.message:(globalThis.hmpFriendlyMessage?.(e.reason)||String(e.reason?.message||e.reason||'Something went wrong. Please try again.')))});
 window.addEventListener('error',e=>{if(e.error?.name==='AbortError')return;if(e.error?.hmpFriendly)return status(e.error.message);if(/ResizeObserver loop|^Script error\.?$/.test(e.message||''))return;if(e.message)status(globalThis.hmpFriendlyMessage?hmpFriendlyMessage(e.error||Error(e.message)):'Something went wrong. Please try again.')});
})();
})();