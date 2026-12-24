// OpenEXR decompression for PIZ, B44 / B44A and DWAA / DWAB blocks, taken from three.js (examples/jsm/loaders/EXRLoader.js,
// three.js dev branch of 2026-12, MIT licence, copyright 2010-2026 three.js authors; see LICENSE in this folder).
// The three.js code was itself written after the OpenEXR library (Industrial Light & Magic, BSD 3-clause) and TinyEXR
// (Syoyo Fujita, BSD 3-clause); their notices follow, as three.js keeps them.
//
// What HMP took: the Huffman decoder, the wavelet decoder, the B44 and DWA decoders and the small readers they use, as
// they are (two tabs of indentation removed). What HMP changed is marked "HMP": no three.js imports (half floats come
// from fromHalf below, the B44 log table rounds like OpenEXR), the compression and channel list come with `info`, DWA
// is async and uses the inflate it is given (the browser's DecompressionStream), DWA skips the data of channels it does
// not know (OpenEXR stores it before the AC data), reads DEFLATE-packed AC data with its compressed size, sizes its
// rows per channel, reads several RLE channels one after another, and PIZ (written here after OpenEXR's PizCompressor)
// takes each channel's own pixel size and sampling. The file layout, offsets, other compressions and pixel conversion
// are HMP's own (visual-viewers/paint/ext/files/exr-codec.mjs).
//
// Referred to the original Industrial Light & Magic OpenEXR implementation and the TinyEXR / Syoyo Fujita
// implementation, so I have preserved their copyright notices.

// /*
// Copyright (c) 2014 - 2017, Syoyo Fujita
// All rights reserved.

// Redistribution and use in source and binary forms, with or without
// modification, are permitted provided that the following conditions are met:
//     * Redistributions of source code must retain the above copyright
//       notice, this list of conditions and the following disclaimer.
//     * Redistributions in binary form must reproduce the above copyright
//       notice, this list of conditions and the following disclaimer in the
//       documentation and/or other materials provided with the distribution.
//     * Neither the name of the Syoyo Fujita nor the
//       names of its contributors may be used to endorse or promote products
//       derived from this software without specific prior written permission.

// THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND
// ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
// WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
// DISCLAIMED. IN NO EVENT SHALL <COPYRIGHT HOLDER> BE LIABLE FOR ANY
// DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES
// (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES;
// LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND
// ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
// (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS
// SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
// */

// // TinyEXR contains some OpenEXR code, which is licensed under ------------

// ///////////////////////////////////////////////////////////////////////////
// //
// // Copyright (c) 2002, Industrial Light & Magic, a division of Lucas
// // Digital Ltd. LLC
// //
// // All rights reserved.
// //
// // Redistribution and use in source and binary forms, with or without
// // modification, are permitted provided that the following conditions are
// // met:
// // *       Redistributions of source code must retain the above copyright
// // notice, this list of conditions and the following disclaimer.
// // *       Redistributions in binary form must reproduce the above
// // copyright notice, this list of conditions and the following disclaimer
// // in the documentation and/or other materials provided with the
// // distribution.
// // *       Neither the name of Industrial Light & Magic nor the names of
// // its contributors may be used to endorse or promote products derived
// // from this software without specific prior written permission.
// //
// // THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS
// // "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT
// // LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR
// // A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT
// // OWNER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL,
// // SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT
// // LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE,
// // DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY
// // THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
// // (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
// // OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
// //
// ///////////////////////////////////////////////////////////////////////////

// // End of OpenEXR license -------------------------------------------------

const USHORT_RANGE = ( 1 << 16 );
const BITMAP_SIZE = ( USHORT_RANGE >> 3 );

const HUF_ENCBITS = 16; // literal (value) bit length
const HUF_DECBITS = 14; // decoding bit size (>= 8)

const HUF_ENCSIZE = ( 1 << HUF_ENCBITS ) + 1; // encoding table size
const HUF_DECSIZE = 1 << HUF_DECBITS; // decoding table size
const HUF_DECMASK = HUF_DECSIZE - 1;

const NBITS = 16;
const A_OFFSET = 1 << ( NBITS - 1 );
const MOD_MASK = ( 1 << NBITS ) - 1;

const SHORT_ZEROCODE_RUN = 59;
const LONG_ZEROCODE_RUN = 63;
const SHORTEST_LONG_RUN = 2 + LONG_ZEROCODE_RUN - SHORT_ZEROCODE_RUN;

const ULONG_SIZE = 8;
const FLOAT32_SIZE = 4;
const INT32_SIZE = 4;
const INT16_SIZE = 2;
const INT8_SIZE = 1;

const STATIC_HUFFMAN = 0;
const DEFLATE = 1;

const UNKNOWN = 0;
const LOSSY_DCT = 1;
const RLE = 2;

const logBase = Math.pow( 2.7182818, 2.2 );

let b44LogTable = null; // lazily initialized for pLinear B44 channels
let dwaToLinearTable = null; // lazily initialized for DWA lossy DCT channels

function reverseLutFromBitmap( bitmap, lut ) {

  let k = 0;

  for ( let i = 0; i < USHORT_RANGE; ++ i ) {

    if ( ( i == 0 ) || ( bitmap[ i >> 3 ] & ( 1 << ( i & 7 ) ) ) ) {

      lut[ k ++ ] = i;

    }

  }

  const n = k - 1;

  while ( k < USHORT_RANGE ) lut[ k ++ ] = 0;

  return n;

}

function hufClearDecTable( hdec ) {

  for ( let i = 0; i < HUF_DECSIZE; i ++ ) {

    hdec[ i ] = {};
    hdec[ i ].len = 0;
    hdec[ i ].lit = 0;
    hdec[ i ].p = null;

  }

}

const getBitsReturn = { l: 0, c: 0, lc: 0 };

function getBits( nBits, c, lc, uInt8Array, inOffset ) {

  while ( lc < nBits ) {

    c = ( c << 8 ) | parseUint8Array( uInt8Array, inOffset );
    lc += 8;

  }

  lc -= nBits;

  getBitsReturn.l = ( c >> lc ) & ( ( 1 << nBits ) - 1 );
  getBitsReturn.c = c;
  getBitsReturn.lc = lc;

}

const hufTableBuffer = new Array( 59 );

function hufCanonicalCodeTable( hcode ) {

  for ( let i = 0; i <= 58; ++ i ) hufTableBuffer[ i ] = 0;
  for ( let i = 0; i < HUF_ENCSIZE; ++ i ) hufTableBuffer[ hcode[ i ] ] += 1;

  let c = 0;

  for ( let i = 58; i > 0; -- i ) {

    const nc = ( ( c + hufTableBuffer[ i ] ) >> 1 );
    hufTableBuffer[ i ] = c;
    c = nc;

  }

  for ( let i = 0; i < HUF_ENCSIZE; ++ i ) {

    const l = hcode[ i ];
    if ( l > 0 ) hcode[ i ] = l | ( hufTableBuffer[ l ] ++ << 6 );

  }

}

function hufUnpackEncTable( uInt8Array, inOffset, ni, im, iM, hcode ) {

  const p = inOffset;
  let c = 0;
  let lc = 0;

  for ( ; im <= iM; im ++ ) {

    if ( p.value - inOffset.value > ni ) return false;

    getBits( 6, c, lc, uInt8Array, p );

    const l = getBitsReturn.l;
    c = getBitsReturn.c;
    lc = getBitsReturn.lc;

    hcode[ im ] = l;

    if ( l == LONG_ZEROCODE_RUN ) {

      if ( p.value - inOffset.value > ni ) {

        throw new Error( 'THREE.EXRLoader: Something wrong with hufUnpackEncTable' );

      }

      getBits( 8, c, lc, uInt8Array, p );

      let zerun = getBitsReturn.l + SHORTEST_LONG_RUN;
      c = getBitsReturn.c;
      lc = getBitsReturn.lc;

      if ( im + zerun > iM + 1 ) {

        throw new Error( 'THREE.EXRLoader: Something wrong with hufUnpackEncTable' );

      }

      while ( zerun -- ) hcode[ im ++ ] = 0;

      im --;

    } else if ( l >= SHORT_ZEROCODE_RUN ) {

      let zerun = l - SHORT_ZEROCODE_RUN + 2;

      if ( im + zerun > iM + 1 ) {

        throw new Error( 'THREE.EXRLoader: Something wrong with hufUnpackEncTable' );

      }

      while ( zerun -- ) hcode[ im ++ ] = 0;

      im --;

    }

  }

  hufCanonicalCodeTable( hcode );

}

function hufLength( code ) {

  return code & 63;

}

function hufCode( code ) {

  return code >> 6;

}

function hufBuildDecTable( hcode, im, iM, hdecod ) {

  for ( ; im <= iM; im ++ ) {

    const c = hufCode( hcode[ im ] );
    const l = hufLength( hcode[ im ] );

    if ( c >> l ) {

      throw new Error( 'THREE.EXRLoader: Invalid table entry' );

    }

    if ( l > HUF_DECBITS ) {

      const pl = hdecod[ ( c >> ( l - HUF_DECBITS ) ) ];

      if ( pl.len ) {

        throw new Error( 'THREE.EXRLoader: Invalid table entry' );

      }

      pl.lit ++;

      if ( pl.p ) {

        const p = pl.p;
        pl.p = new Array( pl.lit );

        for ( let i = 0; i < pl.lit - 1; ++ i ) {

          pl.p[ i ] = p[ i ];

        }

      } else {

        pl.p = new Array( 1 );

      }

      pl.p[ pl.lit - 1 ] = im;

    } else if ( l ) {

      let plOffset = 0;

      for ( let i = 1 << ( HUF_DECBITS - l ); i > 0; i -- ) {

        const pl = hdecod[ ( c << ( HUF_DECBITS - l ) ) + plOffset ];

        if ( pl.len || pl.p ) {

          throw new Error( 'THREE.EXRLoader: Invalid table entry' );

        }

        pl.len = l;
        pl.lit = im;

        plOffset ++;

      }

    }

  }

  return true;

}

const getCharReturn = { c: 0, lc: 0 };

function getChar( c, lc, uInt8Array, inOffset ) {

  c = ( c << 8 ) | parseUint8Array( uInt8Array, inOffset );
  lc += 8;

  getCharReturn.c = c;
  getCharReturn.lc = lc;

}

const getCodeReturn = { c: 0, lc: 0 };

function getCode( po, rlc, c, lc, uInt8Array, inOffset, outBuffer, outBufferOffset, outBufferEndOffset ) {

  if ( po == rlc ) {

    if ( lc < 8 ) {

      getChar( c, lc, uInt8Array, inOffset );
      c = getCharReturn.c;
      lc = getCharReturn.lc;

    }

    lc -= 8;

    let cs = ( c >> lc );
    cs = new Uint8Array( [ cs ] )[ 0 ];

    if ( outBufferOffset.value + cs > outBufferEndOffset ) {

      return false;

    }

    const s = outBuffer[ outBufferOffset.value - 1 ];

    while ( cs -- > 0 ) {

      outBuffer[ outBufferOffset.value ++ ] = s;

    }

  } else if ( outBufferOffset.value < outBufferEndOffset ) {

    outBuffer[ outBufferOffset.value ++ ] = po;

  } else {

    return false;

  }

  getCodeReturn.c = c;
  getCodeReturn.lc = lc;

}

function UInt16( value ) {

  return ( value & 0xFFFF );

}

function Int16( value ) {

  const ref = UInt16( value );
  return ( ref > 0x7FFF ) ? ref - 0x10000 : ref;

}

const wdec14Return = { a: 0, b: 0 };

function wdec14( l, h ) {

  const ls = Int16( l );
  const hs = Int16( h );

  const hi = hs;
  const ai = ls + ( hi & 1 ) + ( hi >> 1 );

  const as = ai;
  const bs = ai - hi;

  wdec14Return.a = as;
  wdec14Return.b = bs;

}

function wdec16( l, h ) {

  const m = UInt16( l );
  const d = UInt16( h );

  const bb = ( m - ( d >> 1 ) ) & MOD_MASK;
  const aa = ( d + bb - A_OFFSET ) & MOD_MASK;

  wdec14Return.a = aa;
  wdec14Return.b = bb;

}

function wav2Decode( buffer, j, nx, ox, ny, oy, mx ) {

  const w14 = mx < ( 1 << 14 );
  const n = ( nx > ny ) ? ny : nx;
  let p = 1;
  let p2;
  let py;

  while ( p <= n ) p <<= 1;

  p >>= 1;
  p2 = p;
  p >>= 1;

  while ( p >= 1 ) {

    py = 0;
    const ey = py + oy * ( ny - p2 );
    const oy1 = oy * p;
    const oy2 = oy * p2;
    const ox1 = ox * p;
    const ox2 = ox * p2;
    let i00, i01, i10, i11;

    for ( ; py <= ey; py += oy2 ) {

      let px = py;
      const ex = py + ox * ( nx - p2 );

      for ( ; px <= ex; px += ox2 ) {

        const p01 = px + ox1;
        const p10 = px + oy1;
        const p11 = p10 + ox1;

        if ( w14 ) {

          wdec14( buffer[ px + j ], buffer[ p10 + j ] );

          i00 = wdec14Return.a;
          i10 = wdec14Return.b;

          wdec14( buffer[ p01 + j ], buffer[ p11 + j ] );

          i01 = wdec14Return.a;
          i11 = wdec14Return.b;

          wdec14( i00, i01 );

          buffer[ px + j ] = wdec14Return.a;
          buffer[ p01 + j ] = wdec14Return.b;

          wdec14( i10, i11 );

          buffer[ p10 + j ] = wdec14Return.a;
          buffer[ p11 + j ] = wdec14Return.b;

        } else {

          wdec16( buffer[ px + j ], buffer[ p10 + j ] );

          i00 = wdec14Return.a;
          i10 = wdec14Return.b;

          wdec16( buffer[ p01 + j ], buffer[ p11 + j ] );

          i01 = wdec14Return.a;
          i11 = wdec14Return.b;

          wdec16( i00, i01 );

          buffer[ px + j ] = wdec14Return.a;
          buffer[ p01 + j ] = wdec14Return.b;

          wdec16( i10, i11 );

          buffer[ p10 + j ] = wdec14Return.a;
          buffer[ p11 + j ] = wdec14Return.b;


        }

      }

      if ( nx & p ) {

        const p10 = px + oy1;

        if ( w14 )
          wdec14( buffer[ px + j ], buffer[ p10 + j ] );
        else
          wdec16( buffer[ px + j ], buffer[ p10 + j ] );

        i00 = wdec14Return.a;
        buffer[ p10 + j ] = wdec14Return.b;

        buffer[ px + j ] = i00;

      }

    }

    if ( ny & p ) {

      let px = py;
      const ex = py + ox * ( nx - p2 );

      for ( ; px <= ex; px += ox2 ) {

        const p01 = px + ox1;

        if ( w14 )
          wdec14( buffer[ px + j ], buffer[ p01 + j ] );
        else
          wdec16( buffer[ px + j ], buffer[ p01 + j ] );

        i00 = wdec14Return.a;
        buffer[ p01 + j ] = wdec14Return.b;

        buffer[ px + j ] = i00;

      }

    }

    p2 = p;
    p >>= 1;

  }

  return py;

}

function hufDecode( encodingTable, decodingTable, uInt8Array, inOffset, ni, rlc, no, outBuffer, outOffset ) {

  let c = 0;
  let lc = 0;
  const outBufferEndOffset = no;
  const inOffsetEnd = Math.trunc( inOffset.value + ( ni + 7 ) / 8 );

  while ( inOffset.value < inOffsetEnd ) {

    getChar( c, lc, uInt8Array, inOffset );

    c = getCharReturn.c;
    lc = getCharReturn.lc;

    while ( lc >= HUF_DECBITS ) {

      const index = ( c >> ( lc - HUF_DECBITS ) ) & HUF_DECMASK;
      const pl = decodingTable[ index ];

      if ( pl.len ) {

        lc -= pl.len;

        getCode( pl.lit, rlc, c, lc, uInt8Array, inOffset, outBuffer, outOffset, outBufferEndOffset );

        c = getCodeReturn.c;
        lc = getCodeReturn.lc;

      } else {

        if ( ! pl.p ) {

          throw new Error( 'THREE.EXRLoader: hufDecode issues' );

        }

        let j;

        for ( j = 0; j < pl.lit; j ++ ) {

          const l = hufLength( encodingTable[ pl.p[ j ] ] );

          while ( lc < l && inOffset.value < inOffsetEnd ) {

            getChar( c, lc, uInt8Array, inOffset );

            c = getCharReturn.c;
            lc = getCharReturn.lc;

          }

          if ( lc >= l ) {

            if ( hufCode( encodingTable[ pl.p[ j ] ] ) == ( ( c >> ( lc - l ) ) & ( ( 1 << l ) - 1 ) ) ) {

              lc -= l;

              getCode( pl.p[ j ], rlc, c, lc, uInt8Array, inOffset, outBuffer, outOffset, outBufferEndOffset );

              c = getCodeReturn.c;
              lc = getCodeReturn.lc;

              break;

            }

          }

        }

        if ( j == pl.lit ) {

          throw new Error( 'THREE.EXRLoader: hufDecode issues' );

        }

      }

    }

  }

  const i = ( 8 - ni ) & 7;

  c >>= i;
  lc -= i;

  while ( lc > 0 ) {

    const pl = decodingTable[ ( c << ( HUF_DECBITS - lc ) ) & HUF_DECMASK ];

    if ( pl.len ) {

      lc -= pl.len;

      getCode( pl.lit, rlc, c, lc, uInt8Array, inOffset, outBuffer, outOffset, outBufferEndOffset );

      c = getCodeReturn.c;
      lc = getCodeReturn.lc;

    } else {

      throw new Error( 'THREE.EXRLoader: hufDecode issues' );

    }

  }

  return true;

}

function hufUncompress( uInt8Array, inDataView, inOffset, nCompressed, outBuffer, nRaw ) {

  const outOffset = { value: 0 };
  const initialInOffset = inOffset.value;

  const im = parseUint32( inDataView, inOffset );
  const iM = parseUint32( inDataView, inOffset );

  inOffset.value += 4;

  const nBits = parseUint32( inDataView, inOffset );

  inOffset.value += 4;

  if ( im < 0 || im >= HUF_ENCSIZE || iM < 0 || iM >= HUF_ENCSIZE ) {

    throw new Error( 'THREE.EXRLoader: Something wrong with HUF_ENCSIZE' );

  }

  const freq = new Array( HUF_ENCSIZE );
  const hdec = new Array( HUF_DECSIZE );

  hufClearDecTable( hdec );

  const ni = nCompressed - ( inOffset.value - initialInOffset );

  hufUnpackEncTable( uInt8Array, inOffset, ni, im, iM, freq );

  if ( nBits > 8 * ( nCompressed - ( inOffset.value - initialInOffset ) ) ) {

    throw new Error( 'THREE.EXRLoader: Something wrong with hufUncompress' );

  }

  hufBuildDecTable( freq, im, iM, hdec );

  hufDecode( freq, hdec, uInt8Array, inOffset, nBits, iM, nRaw, outBuffer, outOffset );

}

function applyLut( lut, data, nData ) {

  for ( let i = 0; i < nData; ++ i ) {

    data[ i ] = lut[ data[ i ] ];

  }

}

function predictor( source ) {

  for ( let t = 1; t < source.length; t ++ ) {

    const d = source[ t - 1 ] + source[ t ] - 128;
    source[ t ] = d;

  }

}

function interleaveScalar( source, out ) {

  let t1 = 0;
  let t2 = Math.floor( ( source.length + 1 ) / 2 );
  let s = 0;
  const stop = source.length - 1;

  while ( true ) {

    if ( s > stop ) break;
    out[ s ++ ] = source[ t1 ++ ];

    if ( s > stop ) break;
    out[ s ++ ] = source[ t2 ++ ];

  }

}

function decodeRunLength( source ) {

  let size = source.byteLength;
  const out = new Array();
  let p = 0;

  const reader = new DataView( source );

  while ( size > 0 ) {

    const l = reader.getInt8( p ++ );

    if ( l < 0 ) {

      const count = - l;
      size -= count + 1;

      for ( let i = 0; i < count; i ++ ) {

        out.push( reader.getUint8( p ++ ) );

      }


    } else {

      const count = l;
      size -= 2;

      const value = reader.getUint8( p ++ );

      for ( let i = 0; i < count + 1; i ++ ) {

        out.push( value );

      }

    }

  }

  return out;

}

function lossyDctDecode( cscSet, rowPtrs, channelData, acBuffer, dcBuffer, outBuffer ) {

  let dataView = new DataView( outBuffer.buffer );

  const width = channelData[ cscSet.idx[ 0 ] ].width;
  const height = channelData[ cscSet.idx[ 0 ] ].height;

  const numComp = 3;

  const numFullBlocksX = Math.floor( width / 8.0 );
  const numBlocksX = Math.ceil( width / 8.0 );
  const numBlocksY = Math.ceil( height / 8.0 );
  const leftoverX = width - ( numBlocksX - 1 ) * 8;
  const leftoverY = height - ( numBlocksY - 1 ) * 8;

  const currAcComp = { value: 0 };
  const currDcComp = new Array( numComp );
  const dctData = new Array( numComp );
  const halfZigBlock = new Array( numComp );
  const rowBlock = new Array( numComp );
  const rowOffsets = new Array( numComp );

  for ( let comp = 0; comp < numComp; ++ comp ) {

    rowOffsets[ comp ] = rowPtrs[ cscSet.idx[ comp ] ];
    currDcComp[ comp ] = ( comp < 1 ) ? 0 : currDcComp[ comp - 1 ] + numBlocksX * numBlocksY;
    dctData[ comp ] = new Float32Array( 64 );
    halfZigBlock[ comp ] = new Uint16Array( 64 );
    rowBlock[ comp ] = new Uint16Array( numBlocksX * 64 );

  }

  for ( let blocky = 0; blocky < numBlocksY; ++ blocky ) {

    let maxY = 8;

    if ( blocky == numBlocksY - 1 )
      maxY = leftoverY;

    let maxX = 8;

    for ( let blockx = 0; blockx < numBlocksX; ++ blockx ) {

      if ( blockx == numBlocksX - 1 )
        maxX = leftoverX;

      for ( let comp = 0; comp < numComp; ++ comp ) {

        halfZigBlock[ comp ].fill( 0 );

        // set block DC component
        halfZigBlock[ comp ][ 0 ] = dcBuffer[ currDcComp[ comp ] ++ ];
        // set block AC components
        unRleAC( currAcComp, acBuffer, halfZigBlock[ comp ] );

        // UnZigZag block to float
        unZigZag( halfZigBlock[ comp ], dctData[ comp ] );
        // decode float dct
        dctInverse( dctData[ comp ] );

      }

      if ( numComp == 3 ) {

        csc709Inverse( dctData );

      }

      for ( let comp = 0; comp < numComp; ++ comp ) {

        convertToHalf( dctData[ comp ], rowBlock[ comp ], blockx * 64 );

      }

    } // blockx

    let offset = 0;

    for ( let comp = 0; comp < numComp; ++ comp ) {

      const type = channelData[ cscSet.idx[ comp ] ].type;

      for ( let y = 8 * blocky; y < 8 * blocky + maxY; ++ y ) {

        offset = rowOffsets[ comp ][ y ];

        for ( let blockx = 0; blockx < numFullBlocksX; ++ blockx ) {

          const src = blockx * 64 + ( ( y & 0x7 ) * 8 );

          dataView.setUint16( offset + 0 * INT16_SIZE * type, rowBlock[ comp ][ src + 0 ], true );
          dataView.setUint16( offset + 1 * INT16_SIZE * type, rowBlock[ comp ][ src + 1 ], true );
          dataView.setUint16( offset + 2 * INT16_SIZE * type, rowBlock[ comp ][ src + 2 ], true );
          dataView.setUint16( offset + 3 * INT16_SIZE * type, rowBlock[ comp ][ src + 3 ], true );

          dataView.setUint16( offset + 4 * INT16_SIZE * type, rowBlock[ comp ][ src + 4 ], true );
          dataView.setUint16( offset + 5 * INT16_SIZE * type, rowBlock[ comp ][ src + 5 ], true );
          dataView.setUint16( offset + 6 * INT16_SIZE * type, rowBlock[ comp ][ src + 6 ], true );
          dataView.setUint16( offset + 7 * INT16_SIZE * type, rowBlock[ comp ][ src + 7 ], true );

          offset += 8 * INT16_SIZE * type;

        }

      }

      // handle partial X blocks
      if ( numFullBlocksX != numBlocksX ) {

        for ( let y = 8 * blocky; y < 8 * blocky + maxY; ++ y ) {

          const offset = rowOffsets[ comp ][ y ] + 8 * numFullBlocksX * INT16_SIZE * type;
          const src = numFullBlocksX * 64 + ( ( y & 0x7 ) * 8 );

          for ( let x = 0; x < maxX; ++ x ) {

            dataView.setUint16( offset + x * INT16_SIZE * type, rowBlock[ comp ][ src + x ], true );

          }

        }

      }

    } // comp

  } // blocky

  const halfRow = new Uint16Array( width );
  dataView = new DataView( outBuffer.buffer );

  // convert channels back to float, if needed
  for ( let comp = 0; comp < numComp; ++ comp ) {

    channelData[ cscSet.idx[ comp ] ].decoded = true;
    const type = channelData[ cscSet.idx[ comp ] ].type;

    if ( type != 2 ) continue; // HMP: the type of this component's channel

    for ( let y = 0; y < height; ++ y ) {

      const offset = rowOffsets[ comp ][ y ];

      for ( let x = 0; x < width; ++ x ) {

        halfRow[ x ] = dataView.getUint16( offset + x * INT16_SIZE * type, true );

      }

      for ( let x = 0; x < width; ++ x ) {

        dataView.setFloat32( offset + x * INT16_SIZE * type, fromHalf( halfRow[ x ] ), true );

      }

    }

  }

}

function lossyDctChannelDecode( channelIndex, rowPtrs, channelData, acBuffer, dcBuffer, outBuffer ) {

  const dataView = new DataView( outBuffer.buffer );
  const cd = channelData[ channelIndex ];
  const width = cd.width;
  const height = cd.height;

  const numBlocksX = Math.ceil( width / 8.0 );
  const numBlocksY = Math.ceil( height / 8.0 );
  const numFullBlocksX = Math.floor( width / 8.0 );
  const leftoverX = width - ( numBlocksX - 1 ) * 8;
  const leftoverY = height - ( numBlocksY - 1 ) * 8;

  const currAcComp = { value: 0 };
  let currDcComp = 0;
  const dctData = new Float32Array( 64 );
  const halfZigBlock = new Uint16Array( 64 );
  const rowBlock = new Uint16Array( numBlocksX * 64 );

  for ( let blocky = 0; blocky < numBlocksY; ++ blocky ) {

    let maxY = 8;

    if ( blocky == numBlocksY - 1 ) maxY = leftoverY;

    for ( let blockx = 0; blockx < numBlocksX; ++ blockx ) {

      halfZigBlock.fill( 0 );
      halfZigBlock[ 0 ] = dcBuffer[ currDcComp ++ ];
      unRleAC( currAcComp, acBuffer, halfZigBlock );
      unZigZag( halfZigBlock, dctData );
      dctInverse( dctData );
      convertToHalf( dctData, rowBlock, blockx * 64 );

    }

    // Write decoded data to output buffer
    for ( let y = 8 * blocky; y < 8 * blocky + maxY; ++ y ) {

      let offset = rowPtrs[ channelIndex ][ y ];

      for ( let blockx = 0; blockx < numFullBlocksX; ++ blockx ) {

        const src = blockx * 64 + ( ( y & 0x7 ) * 8 );

        for ( let x = 0; x < 8; ++ x ) {

          dataView.setUint16( offset + x * INT16_SIZE * cd.type, rowBlock[ src + x ], true );

        }

        offset += 8 * INT16_SIZE * cd.type;

      }

      if ( numBlocksX != numFullBlocksX ) {

        const src = numFullBlocksX * 64 + ( ( y & 0x7 ) * 8 );

        for ( let x = 0; x < leftoverX; ++ x ) {

          dataView.setUint16( offset + x * INT16_SIZE * cd.type, rowBlock[ src + x ], true );

        }

      }

    }

  }

  cd.decoded = true;

}

function unRleAC( currAcComp, acBuffer, halfZigBlock ) {

  let acValue;
  let dctComp = 1;

  while ( dctComp < 64 ) {

    acValue = acBuffer[ currAcComp.value ];

    if ( acValue == 0xff00 ) {

      dctComp = 64;

    } else if ( acValue >> 8 == 0xff ) {

      dctComp += acValue & 0xff;

    } else {

      halfZigBlock[ dctComp ] = acValue;
      dctComp ++;

    }

    currAcComp.value ++;

  }

}

function unZigZag( src, dst ) {

  dst[ 0 ] = fromHalf( src[ 0 ] );
  dst[ 1 ] = fromHalf( src[ 1 ] );
  dst[ 2 ] = fromHalf( src[ 5 ] );
  dst[ 3 ] = fromHalf( src[ 6 ] );
  dst[ 4 ] = fromHalf( src[ 14 ] );
  dst[ 5 ] = fromHalf( src[ 15 ] );
  dst[ 6 ] = fromHalf( src[ 27 ] );
  dst[ 7 ] = fromHalf( src[ 28 ] );
  dst[ 8 ] = fromHalf( src[ 2 ] );
  dst[ 9 ] = fromHalf( src[ 4 ] );

  dst[ 10 ] = fromHalf( src[ 7 ] );
  dst[ 11 ] = fromHalf( src[ 13 ] );
  dst[ 12 ] = fromHalf( src[ 16 ] );
  dst[ 13 ] = fromHalf( src[ 26 ] );
  dst[ 14 ] = fromHalf( src[ 29 ] );
  dst[ 15 ] = fromHalf( src[ 42 ] );
  dst[ 16 ] = fromHalf( src[ 3 ] );
  dst[ 17 ] = fromHalf( src[ 8 ] );
  dst[ 18 ] = fromHalf( src[ 12 ] );
  dst[ 19 ] = fromHalf( src[ 17 ] );

  dst[ 20 ] = fromHalf( src[ 25 ] );
  dst[ 21 ] = fromHalf( src[ 30 ] );
  dst[ 22 ] = fromHalf( src[ 41 ] );
  dst[ 23 ] = fromHalf( src[ 43 ] );
  dst[ 24 ] = fromHalf( src[ 9 ] );
  dst[ 25 ] = fromHalf( src[ 11 ] );
  dst[ 26 ] = fromHalf( src[ 18 ] );
  dst[ 27 ] = fromHalf( src[ 24 ] );
  dst[ 28 ] = fromHalf( src[ 31 ] );
  dst[ 29 ] = fromHalf( src[ 40 ] );

  dst[ 30 ] = fromHalf( src[ 44 ] );
  dst[ 31 ] = fromHalf( src[ 53 ] );
  dst[ 32 ] = fromHalf( src[ 10 ] );
  dst[ 33 ] = fromHalf( src[ 19 ] );
  dst[ 34 ] = fromHalf( src[ 23 ] );
  dst[ 35 ] = fromHalf( src[ 32 ] );
  dst[ 36 ] = fromHalf( src[ 39 ] );
  dst[ 37 ] = fromHalf( src[ 45 ] );
  dst[ 38 ] = fromHalf( src[ 52 ] );
  dst[ 39 ] = fromHalf( src[ 54 ] );

  dst[ 40 ] = fromHalf( src[ 20 ] );
  dst[ 41 ] = fromHalf( src[ 22 ] );
  dst[ 42 ] = fromHalf( src[ 33 ] );
  dst[ 43 ] = fromHalf( src[ 38 ] );
  dst[ 44 ] = fromHalf( src[ 46 ] );
  dst[ 45 ] = fromHalf( src[ 51 ] );
  dst[ 46 ] = fromHalf( src[ 55 ] );
  dst[ 47 ] = fromHalf( src[ 60 ] );
  dst[ 48 ] = fromHalf( src[ 21 ] );
  dst[ 49 ] = fromHalf( src[ 34 ] );

  dst[ 50 ] = fromHalf( src[ 37 ] );
  dst[ 51 ] = fromHalf( src[ 47 ] );
  dst[ 52 ] = fromHalf( src[ 50 ] );
  dst[ 53 ] = fromHalf( src[ 56 ] );
  dst[ 54 ] = fromHalf( src[ 59 ] );
  dst[ 55 ] = fromHalf( src[ 61 ] );
  dst[ 56 ] = fromHalf( src[ 35 ] );
  dst[ 57 ] = fromHalf( src[ 36 ] );
  dst[ 58 ] = fromHalf( src[ 48 ] );
  dst[ 59 ] = fromHalf( src[ 49 ] );

  dst[ 60 ] = fromHalf( src[ 57 ] );
  dst[ 61 ] = fromHalf( src[ 58 ] );
  dst[ 62 ] = fromHalf( src[ 62 ] );
  dst[ 63 ] = fromHalf( src[ 63 ] );

}

function dctInverse( data ) {

  const a = 0.5 * Math.cos( 3.14159 / 4.0 );
  const b = 0.5 * Math.cos( 3.14159 / 16.0 );
  const c = 0.5 * Math.cos( 3.14159 / 8.0 );
  const d = 0.5 * Math.cos( 3.0 * 3.14159 / 16.0 );
  const e = 0.5 * Math.cos( 5.0 * 3.14159 / 16.0 );
  const f = 0.5 * Math.cos( 3.0 * 3.14159 / 8.0 );
  const g = 0.5 * Math.cos( 7.0 * 3.14159 / 16.0 );

  const alpha = new Array( 4 );
  const beta = new Array( 4 );
  const theta = new Array( 4 );
  const gamma = new Array( 4 );

  for ( let row = 0; row < 8; ++ row ) {

    const rowPtr = row * 8;

    alpha[ 0 ] = c * data[ rowPtr + 2 ];
    alpha[ 1 ] = f * data[ rowPtr + 2 ];
    alpha[ 2 ] = c * data[ rowPtr + 6 ];
    alpha[ 3 ] = f * data[ rowPtr + 6 ];

    beta[ 0 ] = b * data[ rowPtr + 1 ] + d * data[ rowPtr + 3 ] + e * data[ rowPtr + 5 ] + g * data[ rowPtr + 7 ];
    beta[ 1 ] = d * data[ rowPtr + 1 ] - g * data[ rowPtr + 3 ] - b * data[ rowPtr + 5 ] - e * data[ rowPtr + 7 ];
    beta[ 2 ] = e * data[ rowPtr + 1 ] - b * data[ rowPtr + 3 ] + g * data[ rowPtr + 5 ] + d * data[ rowPtr + 7 ];
    beta[ 3 ] = g * data[ rowPtr + 1 ] - e * data[ rowPtr + 3 ] + d * data[ rowPtr + 5 ] - b * data[ rowPtr + 7 ];

    theta[ 0 ] = a * ( data[ rowPtr + 0 ] + data[ rowPtr + 4 ] );
    theta[ 3 ] = a * ( data[ rowPtr + 0 ] - data[ rowPtr + 4 ] );
    theta[ 1 ] = alpha[ 0 ] + alpha[ 3 ];
    theta[ 2 ] = alpha[ 1 ] - alpha[ 2 ];

    gamma[ 0 ] = theta[ 0 ] + theta[ 1 ];
    gamma[ 1 ] = theta[ 3 ] + theta[ 2 ];
    gamma[ 2 ] = theta[ 3 ] - theta[ 2 ];
    gamma[ 3 ] = theta[ 0 ] - theta[ 1 ];

    data[ rowPtr + 0 ] = gamma[ 0 ] + beta[ 0 ];
    data[ rowPtr + 1 ] = gamma[ 1 ] + beta[ 1 ];
    data[ rowPtr + 2 ] = gamma[ 2 ] + beta[ 2 ];
    data[ rowPtr + 3 ] = gamma[ 3 ] + beta[ 3 ];

    data[ rowPtr + 4 ] = gamma[ 3 ] - beta[ 3 ];
    data[ rowPtr + 5 ] = gamma[ 2 ] - beta[ 2 ];
    data[ rowPtr + 6 ] = gamma[ 1 ] - beta[ 1 ];
    data[ rowPtr + 7 ] = gamma[ 0 ] - beta[ 0 ];

  }

  for ( let column = 0; column < 8; ++ column ) {

    alpha[ 0 ] = c * data[ 16 + column ];
    alpha[ 1 ] = f * data[ 16 + column ];
    alpha[ 2 ] = c * data[ 48 + column ];
    alpha[ 3 ] = f * data[ 48 + column ];

    beta[ 0 ] = b * data[ 8 + column ] + d * data[ 24 + column ] + e * data[ 40 + column ] + g * data[ 56 + column ];
    beta[ 1 ] = d * data[ 8 + column ] - g * data[ 24 + column ] - b * data[ 40 + column ] - e * data[ 56 + column ];
    beta[ 2 ] = e * data[ 8 + column ] - b * data[ 24 + column ] + g * data[ 40 + column ] + d * data[ 56 + column ];
    beta[ 3 ] = g * data[ 8 + column ] - e * data[ 24 + column ] + d * data[ 40 + column ] - b * data[ 56 + column ];

    theta[ 0 ] = a * ( data[ column ] + data[ 32 + column ] );
    theta[ 3 ] = a * ( data[ column ] - data[ 32 + column ] );

    theta[ 1 ] = alpha[ 0 ] + alpha[ 3 ];
    theta[ 2 ] = alpha[ 1 ] - alpha[ 2 ];

    gamma[ 0 ] = theta[ 0 ] + theta[ 1 ];
    gamma[ 1 ] = theta[ 3 ] + theta[ 2 ];
    gamma[ 2 ] = theta[ 3 ] - theta[ 2 ];
    gamma[ 3 ] = theta[ 0 ] - theta[ 1 ];

    data[ 0 + column ] = gamma[ 0 ] + beta[ 0 ];
    data[ 8 + column ] = gamma[ 1 ] + beta[ 1 ];
    data[ 16 + column ] = gamma[ 2 ] + beta[ 2 ];
    data[ 24 + column ] = gamma[ 3 ] + beta[ 3 ];

    data[ 32 + column ] = gamma[ 3 ] - beta[ 3 ];
    data[ 40 + column ] = gamma[ 2 ] - beta[ 2 ];
    data[ 48 + column ] = gamma[ 1 ] - beta[ 1 ];
    data[ 56 + column ] = gamma[ 0 ] - beta[ 0 ];

  }

}

function csc709Inverse( data ) {

  for ( let i = 0; i < 64; ++ i ) {

    const y = data[ 0 ][ i ];
    const cb = data[ 1 ][ i ];
    const cr = data[ 2 ][ i ];

    data[ 0 ][ i ] = y + 1.5747 * cr;
    data[ 1 ][ i ] = y - 0.1873 * cb - 0.4682 * cr;
    data[ 2 ][ i ] = y + 1.8556 * cb;

  }

}

const _f32 = new Float32Array( 1 );
const _u32 = new Uint32Array( _f32.buffer );

// float -> half bits with round-to-nearest-even, like Imath's float_to_half
// (DataUtils.toHalfFloat truncates, which is what put DWA output 1-5 ulp off OpenEXR).
function floatToHalfBits( f ) {

  _f32[ 0 ] = f;
  const x = _u32[ 0 ];
  const sign = ( x >>> 16 ) & 0x8000;
  const a = x & 0x7fffffff;

  if ( a >= 0x47800000 ) return sign | ( a > 0x7f800000 ? 0x7e00 : 0x7c00 ); // overflow, Inf, NaN

  if ( a < 0x38800000 ) { // subnormal or zero in half

    _f32[ 0 ] = Math.abs( f ) + 0.5; // 0.5 = 2^-1: forces rounding to a 2^-24 grid
    return sign | ( _u32[ 0 ] - 0x3f000000 );

  }

  const r = a + 0xfff + ( ( a >>> 13 ) & 1 );
  return sign | ( ( r - 0x38000000 ) >>> 13 );

}

function convertToHalf( src, dst, idx ) {

  if ( dwaToLinearTable === null ) {

    // Mirrors OpenEXR dwaLookups.cpp: gamma 2.2 below 1, log curve above,
    // applied to the half bits after rounding so results match bit for bit.

    dwaToLinearTable = new Uint16Array( 65536 );

    for ( let i = 1; i < 65536; ++ i ) {

      if ( ( i & 0x7c00 ) === 0x7c00 ) continue; // NaN / Inf -> 0

      const h = fromHalf( i );
      const v = Math.abs( h );
      const linear = v <= 1 ? Math.pow( v, 2.2 ) : Math.pow( logBase, v - 1 );

      dwaToLinearTable[ i ] = floatToHalfBits( h < 0 ? - linear : linear );

    }

  }

  for ( let i = 0; i < 64; ++ i ) {

    dst[ idx + i ] = dwaToLinearTable[ floatToHalfBits( src[ i ] ) ];

  }

}

function uncompressB44( info ) {

  const src = info.array;
  let srcOffset = info.offset.value;

  const width = info.columns;
  const height = info.lines;
  const channels = info.inputChannels;
  const totalBytes = info.totalBytes;

  // B44A allows 3-byte flat blocks; B44 always uses 14-byte blocks
  const isB44A = info.compression === 'B44A'; // HMP: the compression comes with info

  // Output buffer organised as:
  // for each scanline y: [ ch0 pixels (w×2 bytes) | ch1 pixels | … ]
  const outBuffer = new Uint8Array( height * width * totalBytes );

  // Reusable 4×4 block buffer
  const block = new Uint16Array( 16 );

  // chByteOffset mirrors channelByteOffsets accumulation in setupDecoder
  let chByteOffset = 0;

  for ( let c = 0; c < channels.length; c ++ ) {

    const channel = channels[ c ];
    const pixelSize = channel.pixelType * 2; // HALF=2, FLOAT=4

    // Effective dimensions for this channel (subsampled channels are smaller)
    const chanWidth = Math.ceil( width / channel.xSampling );
    const chanHeight = Math.ceil( height / channel.ySampling );
    const isFullRes = channel.xSampling === 1 && channel.ySampling === 1;

    if ( channel.pixelType !== 1 ) {

      // Non-HALF channels are stored raw, scanline by scanline
      for ( let y = 0; y < chanHeight; y ++ ) {

        if ( isFullRes ) {

          const lineBase = y * width * totalBytes + chByteOffset * width;
          for ( let x = 0; x < chanWidth * pixelSize; x ++ ) {

            outBuffer[ lineBase + x ] = src[ srcOffset ++ ];

          }

        } else {

          srcOffset += chanWidth * pixelSize;

        }

      }

      chByteOffset += pixelSize;
      continue;

    }

    // HALF channel — process 4×4 blocks at effective channel dimensions
    const numBlocksX = Math.ceil( chanWidth / 4 );
    const numBlocksY = Math.ceil( chanHeight / 4 );

    for ( let by = 0; by < numBlocksY; by ++ ) {

      for ( let bx = 0; bx < numBlocksX; bx ++ ) {

        // B44A only: flat-block when shift ≥ 13 (byte[2] ≥ 52)
        if ( isB44A && src[ srcOffset + 2 ] >= 52 ) {

          // 3-byte flat block — all 16 pixels share one value
          const t = ( src[ srcOffset ] << 8 ) | src[ srcOffset + 1 ];
          const h = ( t & 0x8000 ) ? ( t & 0x7fff ) : ( ( ~ t ) & 0xffff );
          block.fill( h );
          srcOffset += 3;

        } else {

          // 14-byte B44 block
          const s0 = ( src[ srcOffset ] << 8 ) | src[ srcOffset + 1 ];
          const shift = src[ srcOffset + 2 ] >> 2;
          const bias = 0x20 << shift;

          // Reconstruct 16 ordered-magnitude values from 6-bit running deltas.
          // Prediction structure (row = 4 pixels wide):
          //   column 0 top-to-bottom: s0 → s4 → s8  → s12
          //   then row-wise:          s0 → s1 → s2  → s3
          //                           s4 → s5 → s6  → s7  etc.

          const s4 = ( s0 + ( ( ( src[ srcOffset + 2 ] << 4 ) | ( src[ srcOffset + 3 ] >> 4 ) ) & 0x3f ) * ( 1 << shift ) - bias ) & 0xffff;
          const s8 = ( s4 + ( ( ( src[ srcOffset + 3 ] << 2 ) | ( src[ srcOffset + 4 ] >> 6 ) ) & 0x3f ) * ( 1 << shift ) - bias ) & 0xffff;
          const s12 = ( s8 + ( src[ srcOffset + 4 ] & 0x3f ) * ( 1 << shift ) - bias ) & 0xffff;

          const s1 = ( s0 + ( ( src[ srcOffset + 5 ] >> 2 ) & 0x3f ) * ( 1 << shift ) - bias ) & 0xffff;
          const s5 = ( s4 + ( ( ( src[ srcOffset + 5 ] << 4 ) | ( src[ srcOffset + 6 ] >> 4 ) ) & 0x3f ) * ( 1 << shift ) - bias ) & 0xffff;
          const s9 = ( s8 + ( ( ( src[ srcOffset + 6 ] << 2 ) | ( src[ srcOffset + 7 ] >> 6 ) ) & 0x3f ) * ( 1 << shift ) - bias ) & 0xffff;
          const s13 = ( s12 + ( src[ srcOffset + 7 ] & 0x3f ) * ( 1 << shift ) - bias ) & 0xffff;

          const s2 = ( s1 + ( ( src[ srcOffset + 8 ] >> 2 ) & 0x3f ) * ( 1 << shift ) - bias ) & 0xffff;
          const s6 = ( s5 + ( ( ( src[ srcOffset + 8 ] << 4 ) | ( src[ srcOffset + 9 ] >> 4 ) ) & 0x3f ) * ( 1 << shift ) - bias ) & 0xffff;
          const s10 = ( s9 + ( ( ( src[ srcOffset + 9 ] << 2 ) | ( src[ srcOffset + 10 ] >> 6 ) ) & 0x3f ) * ( 1 << shift ) - bias ) & 0xffff;
          const s14 = ( s13 + ( src[ srcOffset + 10 ] & 0x3f ) * ( 1 << shift ) - bias ) & 0xffff;

          const s3 = ( s2 + ( ( src[ srcOffset + 11 ] >> 2 ) & 0x3f ) * ( 1 << shift ) - bias ) & 0xffff;
          const s7 = ( s6 + ( ( ( src[ srcOffset + 11 ] << 4 ) | ( src[ srcOffset + 12 ] >> 4 ) ) & 0x3f ) * ( 1 << shift ) - bias ) & 0xffff;
          const s11 = ( s10 + ( ( ( src[ srcOffset + 12 ] << 2 ) | ( src[ srcOffset + 13 ] >> 6 ) ) & 0x3f ) * ( 1 << shift ) - bias ) & 0xffff;
          const s15 = ( s14 + ( src[ srcOffset + 13 ] & 0x3f ) * ( 1 << shift ) - bias ) & 0xffff;

          // Convert ordered-magnitude → half-float:
          // positive (bit15=1): clear sign bit; negative (bit15=0): invert all bits
          const t = [ s0, s1, s2, s3, s4, s5, s6, s7, s8, s9, s10, s11, s12, s13, s14, s15 ];
          for ( let i = 0; i < 16; i ++ ) {

            block[ i ] = ( t[ i ] & 0x8000 ) ? ( t[ i ] & 0x7fff ) : ( ( ~ t[ i ] ) & 0xffff );

          }

          srcOffset += 14;

        }

        // pLinear channels: data was stored as exp(x/8), convert back with 8·log(x)
        if ( channel.pLinear ) {

          if ( b44LogTable === null ) {

            b44LogTable = new Uint16Array( 65536 );
            for ( let i = 0; i < 65536; i ++ ) {

              if ( ( i & 0x7c00 ) === 0x7c00 || i > 0x8000 ) {

                b44LogTable[ i ] = 0;

              } else {

                const f = fromHalf( i );
                b44LogTable[ i ] = ( f <= 0 ) ? 0 : floatToHalfBits( 8 * Math.log( f ) );

              }

            }

          }

          for ( let i = 0; i < 16; i ++ ) block[ i ] = b44LogTable[ block[ i ] ];

        }

        // Scatter the 16 pixels into the scanline-interleaved output buffer.
        // For subsampled channels (e.g. RY/BY with xSampling=ySampling=2) each decoded
        // pixel is replicated across its xSampling×ySampling footprint so the output
        // buffer has uniform full-resolution scanlines that parseScanline can read directly.
        for ( let py = 0; py < 4; py ++ ) {

          const chanY = by * 4 + py;
          if ( chanY >= chanHeight ) continue;

          for ( let px = 0; px < 4; px ++ ) {

            const chanX = bx * 4 + px;
            if ( chanX >= chanWidth ) continue;

            const val = block[ py * 4 + px ];

            for ( let dy = 0; dy < channel.ySampling; dy ++ ) {

              const fullY = chanY * channel.ySampling + dy;
              if ( fullY >= height ) continue;

              for ( let dx = 0; dx < channel.xSampling; dx ++ ) {

                const fullX = chanX * channel.xSampling + dx;
                if ( fullX >= width ) continue;

                const outIdx = fullY * width * totalBytes + chByteOffset * width + fullX * 2;
                outBuffer[ outIdx ] = val & 0xff;
                outBuffer[ outIdx + 1 ] = ( val >> 8 ) & 0xff;

              }

            }

          }

        }

      }

    }

    chByteOffset += 2; // HALF = 2 bytes per pixel

  }

  return new DataView( outBuffer.buffer );

}

async function uncompressDWA( info, inflate ) { // HMP: async; inflate(bytes) -> Promise<Uint8Array> (zlib framing)

  const inDataView = info.viewer;
  const inOffset = { value: info.offset.value };
  const outBuffer = new Uint8Array( info.columns * info.lines * info.totalBytes ); // HMP: channels may differ in size

  // Read compression header information
  const dwaHeader = {

    version: parseInt64( inDataView, inOffset ),
    unknownUncompressedSize: parseInt64( inDataView, inOffset ),
    unknownCompressedSize: parseInt64( inDataView, inOffset ),
    acCompressedSize: parseInt64( inDataView, inOffset ),
    dcCompressedSize: parseInt64( inDataView, inOffset ),
    rleCompressedSize: parseInt64( inDataView, inOffset ),
    rleUncompressedSize: parseInt64( inDataView, inOffset ),
    rleRawSize: parseInt64( inDataView, inOffset ),
    totalAcUncompressedCount: parseInt64( inDataView, inOffset ),
    totalDcUncompressedCount: parseInt64( inDataView, inOffset ),
    acCompression: parseInt64( inDataView, inOffset )

  };

  if ( dwaHeader.version < 2 )
    throw new Error( 'THREE.EXRLoader: ' + info.compression + ' version ' + dwaHeader.version + ' is unsupported' );

  // Read channel ruleset information
  const channelRules = new Array();
  let ruleSize = parseUint16( inDataView, inOffset ) - INT16_SIZE;

  while ( ruleSize > 0 ) {

    const name = parseNullTerminatedString( inDataView.buffer, inOffset );
    const value = parseUint8( inDataView, inOffset );
    const compression = ( value >> 2 ) & 3;
    const csc = ( value >> 4 ) - 1;
    const index = new Int8Array( [ csc ] )[ 0 ];
    const type = parseUint8( inDataView, inOffset );

    channelRules.push( {
      name: name,
      index: index,
      type: type,
      compression: compression,
    } );

    ruleSize -= name.length + 3;

  }

  // Classify channels
  const channels = info.inputChannels; // HMP: the block's channels
  const channelData = new Array( info.inputChannels.length );

  for ( let i = 0; i < info.inputChannels.length; ++ i ) {

    const cd = channelData[ i ] = {};
    const channel = channels[ i ];

    cd.name = channel.name;
    cd.compression = UNKNOWN;
    cd.decoded = false;
    cd.type = channel.pixelType;
    cd.pLinear = channel.pLinear;
    cd.width = info.columns;
    cd.height = info.lines;

  }

  const cscSet = {
    idx: new Array( 3 )
  };

  for ( let offset = 0; offset < info.inputChannels.length; ++ offset ) {

    const cd = channelData[ offset ];

    const dotIndex = cd.name.lastIndexOf( '.' );
    const suffix = dotIndex >= 0 ? cd.name.substring( dotIndex + 1 ) : cd.name;

    for ( let i = 0; i < channelRules.length; ++ i ) {

      const rule = channelRules[ i ];

      if ( suffix === rule.name && cd.type === rule.type ) {

        cd.compression = rule.compression;

        if ( rule.index >= 0 ) {

          cscSet.idx[ rule.index ] = offset;

        }

        cd.offset = offset;

      }

    }

  }

  let acBuffer, dcBuffer, rleBuffer;

  // HMP: the data of UNKNOWN channels comes first; Paint does not use those channels, so it is skipped
  inOffset.value += dwaHeader.unknownCompressedSize;

  // Read DCT - AC component data
  if ( dwaHeader.acCompressedSize > 0 ) {

    switch ( dwaHeader.acCompression ) {

      case STATIC_HUFFMAN:

        acBuffer = new Uint16Array( dwaHeader.totalAcUncompressedCount );
        hufUncompress( info.array, inDataView, inOffset, dwaHeader.acCompressedSize, acBuffer, dwaHeader.totalAcUncompressedCount );
        break;

      case DEFLATE:

        // HMP: the compressed size (not the count), and the async inflate
        const compressed = info.array.slice( inOffset.value, inOffset.value + dwaHeader.acCompressedSize );
        const data = ( await inflate( compressed ) ).slice();
        acBuffer = new Uint16Array( data.buffer, 0, data.length >> 1 );
        inOffset.value += dwaHeader.acCompressedSize;
        break;

    }


  }

  // Read DCT - DC component data
  if ( dwaHeader.dcCompressedSize > 0 ) {

    // HMP: zlib + predictor + interleave with the async inflate
    const dc = await zipBlock( info.array.slice( inOffset.value, inOffset.value + dwaHeader.dcCompressedSize ), inflate );
    dcBuffer = new Uint16Array( dc.buffer, 0, dc.length >> 1 );
    inOffset.value += dwaHeader.dcCompressedSize;

  }

  // Read RLE compressed data
  if ( dwaHeader.rleRawSize > 0 ) {

    const compressed = info.array.slice( inOffset.value, inOffset.value + dwaHeader.rleCompressedSize );
    const data = ( await inflate( compressed ) ).slice(); // HMP: async inflate
    rleBuffer = decodeRunLength( data.buffer );

    inOffset.value += dwaHeader.rleCompressedSize;

  }

  // Prepare outbuffer data offset
  let outBufferEnd = 0;
  const rowOffsets = new Array( channelData.length );
  for ( let i = 0; i < rowOffsets.length; ++ i ) {

    rowOffsets[ i ] = new Array();

  }

  for ( let y = 0; y < info.lines; ++ y ) {

    for ( let chan = 0; chan < channelData.length; ++ chan ) {

      rowOffsets[ chan ].push( outBufferEnd );
      outBufferEnd += channelData[ chan ].width * bytesOf( channelData[ chan ].type ); // HMP: per-channel size

    }

  }

  // Decode lossy DCT data if we have a valid color space conversion set with the first RGB channel present
  if ( cscSet.idx[ 0 ] !== undefined && channelData[ cscSet.idx[ 0 ] ] ) {

    lossyDctDecode( cscSet, rowOffsets, channelData, acBuffer, dcBuffer, outBuffer );

  }

  // Decode other channels
  let rleBase = 0; // HMP: the RLE channels follow each other in the RLE data
  for ( let i = 0; i < channelData.length; ++ i ) {

    const cd = channelData[ i ];

    if ( cd.decoded ) continue;

    switch ( cd.compression ) {

      case RLE:

        let row = 0;
        let rleOffset = rleBase; // HMP
        const nBytes = bytesOf( cd.type ); // HMP: UINT is 4 bytes
        rleBase += cd.width * cd.height * nBytes;

        for ( let y = 0; y < info.lines; ++ y ) {

          let rowOffsetBytes = rowOffsets[ i ][ row ];

          for ( let x = 0; x < cd.width; ++ x ) {

            for ( let byte = 0; byte < nBytes; ++ byte ) {

              outBuffer[ rowOffsetBytes ++ ] = rleBuffer[ rleOffset + byte * cd.width * cd.height ];

            }

            rleOffset ++;

          }

          row ++;

        }

        break;

      case LOSSY_DCT:

        lossyDctChannelDecode( i, rowOffsets, channelData, acBuffer, dcBuffer, outBuffer );

        break;

      default: // HMP: UNKNOWN channels (not used by Paint) stay zero
        break;

    }

  }

  return new DataView( outBuffer.buffer );

}

function parseNullTerminatedString( buffer, offset ) {

  const uintBuffer = new Uint8Array( buffer );
  let endOffset = 0;

  while ( uintBuffer[ offset.value + endOffset ] != 0 ) {

    endOffset += 1;

  }

  const stringValue = new TextDecoder().decode(
    uintBuffer.slice( offset.value, offset.value + endOffset )
  );

  offset.value = offset.value + endOffset + 1;

  return stringValue;

}

function parseUint32( dataView, offset ) {

  const Uint32 = dataView.getUint32( offset.value, true );

  offset.value = offset.value + INT32_SIZE;

  return Uint32;

}

function parseUint8Array( uInt8Array, offset ) {

  const Uint8 = uInt8Array[ offset.value ];

  offset.value = offset.value + INT8_SIZE;

  return Uint8;

}

function parseUint8( dataView, offset ) {

  const Uint8 = dataView.getUint8( offset.value );

  offset.value = offset.value + INT8_SIZE;

  return Uint8;

}

const parseInt64 = function ( dataView, offset ) {

  const int = Number( dataView.getBigInt64( offset.value, true ) );

  offset.value += ULONG_SIZE;

  return int;

};

function parseUint16( dataView, offset ) {

  const Uint16 = dataView.getUint16( offset.value, true );

  offset.value += INT16_SIZE;

  return Uint16;

}

/* ---------- HMP additions ---------- */
const HALF = new Float32Array( 65536 );
for ( let i = 0; i < 65536; i ++ ) {

  const s = i & 0x8000 ? - 1 : 1, e = ( i >> 10 ) & 31, m = i & 1023;
  HALF[ i ] = e === 0 ? s * m * 5.960464477539063e-8 : e === 31 ? ( m ? NaN : s * Infinity ) : s * ( 1 + m / 1024 ) * Math.pow( 2, e - 15 );

}
function fromHalf( h ) { return HALF[ h & 0xffff ]; }
function bytesOf( pixelType ) { return pixelType === 1 ? 2 : 4; } // HALF 2 bytes, FLOAT and UINT 4
function divp( x, y ) { return x >= 0 ? Math.floor( x / y ) : - Math.floor( ( y - 1 - x ) / y ); }
function modp( x, y ) { return x - y * divp( x, y ); }
// OpenEXR's numSamples: how many samples of a channel with sampling s lie in [a, b]
function numSamples( s, a, b ) { const a1 = divp( a, s ), b1 = divp( b, s ); return b1 - a1 + ( ( a1 * s < a ) ? 0 : 1 ); }

// zlib data, then OpenEXR's predictor and byte interleave (the ZIP block format; DWA keeps its DC values this way)
async function zipBlock( compressed, inflate ) {

  const raw = ( await inflate( compressed ) ).slice();
  const out = new Uint8Array( raw.length );
  predictor( raw );
  interleaveScalar( raw, out );
  return out;

}

// PIZ (after OpenEXR's PizCompressor::uncompress and three.js's uncompressPIZ): a bitmap of the 16-bit values used,
// Huffman-coded wavelet data of each channel, then each line's channels one after another.
// info: { array, viewer, offset: { value }, size, minX, maxX, minY, maxY, inputChannels: [{ pixelType, xSampling, ySampling }] }
function uncompressPIZ( info ) {

  const inDataView = info.viewer;
  const inOffset = { value: info.offset.value };
  const chans = info.inputChannels;
  const pizChannelData = [];
  let outBufferEnd = 0;
  for ( const ch of chans ) {

    const size = ch.pixelType === 1 ? 1 : 2; // in 16-bit units
    const nx = numSamples( ch.xSampling, info.minX, info.maxX ), ny = numSamples( ch.ySampling, info.minY, info.maxY );
    pizChannelData.push( { start: outBufferEnd, end: outBufferEnd, nx, ny, size, ys: ch.ySampling } );
    outBufferEnd += nx * ny * size;

  }

  const outBuffer = new Uint16Array( outBufferEnd );
  const bitmap = new Uint8Array( BITMAP_SIZE );
  const minNonZero = parseUint16( inDataView, inOffset );
  const maxNonZero = parseUint16( inDataView, inOffset );
  if ( maxNonZero >= BITMAP_SIZE ) throw new Error( 'PIZ: bad bitmap range' );
  if ( minNonZero <= maxNonZero ) {

    for ( let i = 0; i < maxNonZero - minNonZero + 1; i ++ ) bitmap[ i + minNonZero ] = parseUint8( inDataView, inOffset );

  }

  const lut = new Uint16Array( USHORT_RANGE );
  const maxValue = reverseLutFromBitmap( bitmap, lut );
  const length = parseUint32( inDataView, inOffset );
  if ( length > 0 ) hufUncompress( info.array, inDataView, inOffset, length, outBuffer, outBufferEnd );

  for ( const cd of pizChannelData ) {

    for ( let j = 0; j < cd.size; ++ j ) wav2Decode( outBuffer, cd.start + j, cd.nx, cd.size, cd.ny, cd.nx * cd.size, maxValue );

  }

  applyLut( lut, outBuffer, outBufferEnd );

  const out = new Uint16Array( outBufferEnd );
  let o = 0;
  for ( let y = info.minY; y <= info.maxY; y ++ ) {

    for ( const cd of pizChannelData ) {

      if ( modp( y, cd.ys ) !== 0 ) continue;
      const n = cd.nx * cd.size;
      out.set( outBuffer.subarray( cd.end, cd.end + n ), o );
      o += n;
      cd.end += n;

    }

  }

  return new DataView( out.buffer );

}

export { uncompressPIZ, uncompressB44, uncompressDWA, zipBlock, predictor, interleaveScalar, numSamples, modp, fromHalf, floatToHalfBits, HALF };
