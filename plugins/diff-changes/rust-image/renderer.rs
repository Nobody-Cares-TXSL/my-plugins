// Optional Linux backend for display-only PNG jobs. See README.md.
#[cfg(not(target_os="linux"))]
compile_error!("This build supports Linux libpng16 only");
use std::{env, ffi::{c_void,c_char,c_int}, io::{self, Write}, ptr, process::ExitCode};

#[repr(C)]
struct PngImage {
    opaque:*mut c_void,version:u32,width:u32,height:u32,format:u32,flags:u32,
    colormap_entries:u32,warning_or_error:u32,message:[c_char;64]
}
impl PngImage {
    fn new()->Self{Self{opaque:ptr::null_mut(),version:1,width:0,height:0,format:0,flags:0,
        colormap_entries:0,warning_or_error:0,message:[0;64]}}
}
impl Drop for PngImage {
    fn drop(&mut self){unsafe{png_image_free(self)}}
}
extern "C" {
    fn png_image_begin_read_from_memory(im:*mut PngImage, memory:*const c_void, size:usize)->c_int;
    fn png_image_finish_read(im:*mut PngImage,bg:*const c_void,buffer:*mut c_void,stride:i32,colormap:*mut c_void)->c_int;
    fn png_image_write_to_memory(im:*mut PngImage,memory:*mut c_void,size:*mut usize,convert:c_int,
        buffer:*const c_void,stride:i32,colormap:*const c_void)->c_int;
    fn png_image_free(im:*mut PngImage);
}
#[derive(PartialEq,Eq)]
struct Geometry{w:usize,h:usize,n:usize}
struct Pixels{g:Geometry,bytes:Vec<u8>}
const B64:&[u8;64]=b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
fn un64(s:&str)->Result<Vec<u8>,&'static str>{
    if s.len()>800_000||s.len()%4!=0{return Err("base64 length")}
    let bs=s.as_bytes();
    let symbol=|a|match a{b'A'..=b'Z'=>Some(a-b'A'),b'a'..=b'z'=>Some(a-b'a'+26),b'0'..=b'9'=>Some(a-b'0'+52),b'+'=>Some(62),b'/'=>Some(63),_=>None};
    let mut out=Vec::with_capacity(bs.len()/4*3);
    for (i,b) in bs.chunks_exact(4).enumerate(){
        let a=symbol(b[0]).ok_or("base64")?;
        let c=symbol(b[1]).ok_or("base64")?;
        out.push(a<<2|c>>4);
        let last=i+1==bs.len()/4;
        if b[2]==b'='{
            if !last||b[3]!=b'='||c&15!=0{return Err("base64 padding")}
            continue
        }
        let d=symbol(b[2]).ok_or("base64")?;
        out.push(c<<4|d>>2);
        if b[3]==b'='{
            if !last||d&3!=0{return Err("base64 padding")}
        }else{out.push(d<<6|symbol(b[3]).ok_or("base64")?);}
    }
    Ok(out)
}
fn as64(b:&[u8])->String{
    let mut out=String::with_capacity(b.len().div_ceil(3)*4);
    for c in b.chunks(3){
        let (a,d,e)=(c[0],*c.get(1).unwrap_or(&0),*c.get(2).unwrap_or(&0));
        out.push(B64[(a>>2) as usize] as char);
        out.push(B64[((a&3)<<4|d>>4) as usize] as char);
        out.push(if c.len()>1{B64[((d&15)<<2|e>>6) as usize] as char}else{'='});
        out.push(if c.len()>2{B64[(e&63) as usize] as char}else{'='});
    }
    out
}
fn dimensions(b:&[u8],limit:usize)->Result<Geometry,&'static str>{
    if b.len()<45||&b[..16]!=b"\x89PNG\r\n\x1a\n\x00\x00\x00\x0dIHDR"{return Err("PNG signature")}
    let w=u32::from_be_bytes(b[16..20].try_into().unwrap()) as usize;
    let h=u32::from_be_bytes(b[20..24].try_into().unwrap()) as usize;
    let n=match (b[24],b[25],b[26],b[27],b[28]){(8,2,0,0,0)=>3,(8,6,0,0,0)=>4,_=>return Err("only internal plain RGB/RGBA PNGs")};
    if w==0||h==0||w.checked_mul(h).is_none_or(|v|v>limit){return Err("image too large")}
    let mut off=8;let mut end_seen=false;
    while off+12<=b.len(){
        let size=u32::from_be_bytes(b[off..off+4].try_into().unwrap()) as usize;
        let end=off+12+size;
        if end>b.len(){return Err("incomplete chunk")}
        match &b[off+4..off+8]{
            b"IHDR" if off==8=>{},b"IDAT"=>{},b"IEND" if size==0&&end==b.len()=>{end_seen=true;break},_=>return Err("unsupported metadata, use fallback"),
        }
        off=end;
    }
    if !end_seen{return Err("missing IEND")}
    Ok(Geometry{w,h,n})
}
fn input(text:&str,limit:usize,rgb_only:bool)->Result<Pixels,&'static str>{
    let png=un64(text)?;
    let g=dimensions(&png,limit)?;
    let mut im=PngImage::new();
    if unsafe{png_image_begin_read_from_memory(&mut im,png.as_ptr().cast(),png.len())}!=1{return Err("image header")}
    if (im.width as usize,im.height as usize)!=(g.w,g.h){return Err("decoder dimension mismatch")}
    im.format=(g.n-1) as u32;
    let mut bytes=vec![0u8;g.w*g.h*g.n];
    if unsafe{png_image_finish_read(&mut im,ptr::null(),bytes.as_mut_ptr().cast(),0,ptr::null_mut())}!=1 || im.warning_or_error !=0{return Err("image decode")}
    // Pillow convert('RGB') on an RGBA image discards alpha (no compositing).
    if rgb_only && g.n==4 {
        let px=g.w*g.h;
        for i in 0..px{bytes.copy_within(i*4..i*4+3,i*3);}
        bytes.truncate(px*3);
        return Ok(Pixels{g:Geometry{n:3,..g},bytes})
    }
    Ok(Pixels{g,bytes})
}
fn png(p:&Pixels,limit:usize)->Result<Vec<u8>,&'static str>{
    let mut out=vec![0u8;limit];
    // Prefer fast compression for the temporary preview; retry normal before failing the size cap.
    for flags in [2u32,0] {
        let mut im=PngImage::new();im.format=(p.g.n-1) as u32;im.width=p.g.w as u32;im.height=p.g.h as u32;im.flags=flags;
        let mut size=out.len();
        let success=unsafe{png_image_write_to_memory(&mut im,out.as_mut_ptr().cast(),&mut size,0,p.bytes.as_ptr().cast(),0,ptr::null())};
        if success==1&&size<=out.len(){
            out.truncate(size);
            // The simplified writer may add an sRGB label even to our untagged
            // source. Remove this metadata from *our own output only*, matching
            // the old Pillow output and allowing native stack -> viewport crops.
            let mut pos=8;
            while pos+12<=out.len(){
                let n=u32::from_be_bytes(out[pos..pos+4].try_into().unwrap()) as usize;
                let end=pos+12+n;
                if end>out.len(){return Err("unexpected encoder output")}
                if &out[pos+4..pos+8]==b"sRGB"{out.drain(pos..end);continue}
                if &out[pos+4..pos+8]==b"IDAT"{break}
                pos=end;
            }
            return Ok(out)
        }
    }
    Err("PNG output budget")
}
fn run()->Result<(),&'static str>{
    let a:Vec<String>=env::args().skip(1).collect();
    let arg=|i:usize|a.get(i).map(String::as_str).ok_or("argument");
    let mode=arg(0)?;
    let (p,limit)=if mode=="crop"{
        let [s,e,l]=[arg(1)?,arg(2)?,arg(3)?].map(|x|x.parse::<usize>());
        let (s,e,l)=(s.map_err(|_|"start")?,e.map_err(|_|"end")?,l.map_err(|_|"logical")?);
        if s>=e||e>l||l>16_000{return Err("crop window")}
        let b=input(&a[4..].concat(),8_000_000,false)?;
        let Geometry{w,h,n}=b.g;
        let lo=(s*h/l).min(h-1);let hi=((e*h).div_ceil(l)).min(h).max(lo+1);
        (Pixels{g:Geometry{w,h:hi-lo,n},bytes:b.bytes[lo*w*n..hi*w*n].to_vec()},280_000)
    }else{
        if a.len()!=4{return Err("arguments")}
        let pos=arg(1)?.parse::<i32>().map_err(|_|"level")?.clamp(0,100) as usize;
        let b=input(arg(2)?,4_000_000,true)?;let mut c=input(arg(3)?,4_000_000,true)?;
        if b.g!=c.g{return Err("unpaired frames")}
        let (w,h,n)=(b.g.w,b.g.h,b.g.n);
        if mode=="stack"{
            let mut dst=Vec::with_capacity(w*(2*h+10)*n);
            dst.extend(&b.bytes);
            for _ in 0..w*10{dst.extend([100,116,139]);}
            dst.extend(&c.bytes);
            (Pixels{g:Geometry{w,h:2*h+10,n},bytes:dst},300_000)
        }else if mode=="swipe"{
            let split=w*pos/100;
            for (src,dst) in b.bytes.chunks_exact(w*n).zip(c.bytes.chunks_exact_mut(w*n)){
                dst[..split*n].copy_from_slice(&src[..split*n]);
                if split>0&&split<w{for x in split..w.min(split+2){dst[x*n..(x+1)*n].copy_from_slice(&[248,250,252]);}}
            }
            (c,300_000)
        }else{return Err("mode")}
    };
    let raw=as64(&png(&p,limit)?);
    writeln!(io::stdout().lock(),"{{\"png\":\"{raw}\",\"dimensions\":[{},{}]}}",p.g.w,p.g.h).map_err(|_|"stdout")?;
    Ok(())
}
fn main()->ExitCode { match run(){Ok(())=>ExitCode::SUCCESS,Err(e)=>{eprintln!("{e}");ExitCode::FAILURE}}}
