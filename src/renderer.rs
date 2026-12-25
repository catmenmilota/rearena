use std::collections::HashMap;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc,
};
use wasm_bindgen::prelude::*;
use web_sys::{HtmlCanvasElement, HtmlImageElement, HtmlVideoElement};
use wgpu::*;

type Pose = [f32; 6];
type InstanceData = [f32; 36];
const STRIDE: u64 = std::mem::size_of::<InstanceData>() as u64;
struct Key {
    t: f32,
    v: f32,
    mode: u8,
    outgoing: [f32; 2],
    incoming: [f32; 2],
}

// Each segment runs from (0,0) to (1,1). Its horizontal axis is time,
// so evaluate y at the parameter that gives the requested x, not at x.
fn bezier(x: f32, a: [f32; 2], b: [f32; 2]) -> f32 {
    let cubic = |u: f64, axis: usize| {
        let r = 1. - u;
        3. * r * u * (r * a[axis] as f64 + u * b[axis] as f64) + u * u * u
    };
    let (mut lo, mut hi) = (0., 1.);
    for _ in 0..24 {
        let u = (lo + hi) * 0.5;
        if cubic(u, 0) < x as f64 {
            lo = u;
        } else {
            hi = u;
        }
    }
    cubic((lo + hi) * 0.5, 1) as f32
}

fn sample(track: &[Key], t: f32, base: f32) -> f32 {
    let i = track.partition_point(|k| k.t <= t);
    match (track.get(i.wrapping_sub(1)), track.get(i)) {
        (None, None) => base,
        (Some(k), None) | (None, Some(k)) => k.v,
        (Some(a), Some(_)) if a.mode == 2 || t == a.t => a.v,
        (Some(a), Some(b)) => {
            let x = (t - a.t) / (b.t - a.t);
            let y = if a.mode == 1 {
                bezier(x, a.outgoing, b.incoming)
            } else {
                x
            };
            a.v + (b.v - a.v) * y
        }
    }
}

type Tracks = [Vec<Key>; 6];
fn set_tracks(tracks: &mut Tracks, keys: &[f32]) -> Result<(), JsValue> {
    for track in tracks.iter_mut() {
        track.clear();
    }
    // Shared layout with compositor.js. Keep allocations across drag updates.
    for k in keys.chunks_exact(8) {
        let track = tracks.get_mut(k[0] as usize).ok_or("Unknown track")?;
        track.push(Key {
            t: k[1],
            v: k[2],
            mode: k[3] as u8,
            outgoing: [k[4], k[5]],
            incoming: [k[6], k[7]],
        });
    }
    Ok(())
}
struct Layer {
    texture: u32,
    text_ratio: f32,
    base: Pose,
    tracks: Tracks,
    data: InstanceData,
}
impl Layer {
    fn at(&self, t: f32) -> Pose {
        let mut pose: Pose = std::array::from_fn(|i| sample(&self.tracks[i], t, self.base[i]));
        pose[2] = pose[2].max(1.);
        pose[3] = pose[3].max(1.);
        pose[4] = pose[4].clamp(0., 100.);
        pose
    }
}
#[wasm_bindgen]
pub struct Renderer {
    device: Device,
    queue: Queue,
    surface: Surface<'static>,
    config: SurfaceConfiguration,
    pipeline: RenderPipeline,
    sampler: Sampler,
    textures: HashMap<u32, (Texture, BindGroup)>,
    buffer: Buffer,
    layers: Vec<Layer>,
    instances: Vec<InstanceData>,
    batches: Vec<(u32, u32, u32)>,
    bg: Color,
    viewport: [f32; 4],
    max: u32,
    failed: Arc<AtomicBool>,
}
fn buffer(device: &Device, size: u64) -> Buffer {
    device.create_buffer(&BufferDescriptor {
        label: None,
        size,
        usage: BufferUsages::VERTEX | BufferUsages::COPY_DST,
        mapped_at_creation: false,
    })
}
fn rgb(c: u32) -> [f32; 3] {
    [16, 8, 0].map(|n| ((c >> n) & 255) as f32 / 255.)
}
#[wasm_bindgen]
pub async fn create(canvas: HtmlCanvasElement, gl: bool) -> Result<Renderer, JsValue> {
    std::panic::set_hook(Box::new(|p| {
        web_sys::console::error_1(&p.to_string().into())
    }));
    let instance = Instance::new(&InstanceDescriptor {
        backends: if gl {
            Backends::GL
        } else {
            Backends::BROWSER_WEBGPU
        },
        ..Default::default()
    });
    let surface = instance
        .create_surface(SurfaceTarget::Canvas(canvas))
        .map_err(|e| e.to_string())?;
    let adapter = instance
        .request_adapter(&RequestAdapterOptions {
            compatible_surface: Some(&surface),
            power_preference: PowerPreference::HighPerformance,
            force_fallback_adapter: false,
        })
        .await
        .ok_or("No adapter")?;
    let limits = Limits::downlevel_webgl2_defaults().using_resolution(adapter.limits());
    let max = limits.max_texture_dimension_2d;
    let (device, queue) = adapter
        .request_device(
            &DeviceDescriptor {
                required_limits: limits,
                ..Default::default()
            },
            None,
        )
        .await
        .map_err(|e| e.to_string())?;
    let mut config = surface
        .get_default_config(&adapter, 1, 1)
        .ok_or("Unsupported surface")?;
    config.format = surface
        .get_capabilities(&adapter)
        .formats
        .into_iter()
        .find(|f| !f.is_srgb())
        .ok_or("No linear surface")?;
    config.width = 0;
    device.push_error_scope(ErrorFilter::Validation);
    let shader = device.create_shader_module(ShaderModuleDescriptor {
        label: Some("ReArena"),
        source: ShaderSource::Wgsl(include_str!("composite.wgsl").into()),
    });
    let attributes = vertex_attr_array![0=>Float32x4,1=>Float32x4,2=>Float32x4,3=>Float32x4,4=>Float32x4,5=>Float32x4,6=>Float32x4,7=>Float32x4,8=>Float32x4];
    let pipeline = device.create_render_pipeline(&RenderPipelineDescriptor {
        label: None,
        layout: None,
        vertex: VertexState {
            module: &shader,
            entry_point: Some("vertex"),
            compilation_options: Default::default(),
            buffers: &[VertexBufferLayout {
                array_stride: STRIDE,
                step_mode: VertexStepMode::Instance,
                attributes: &attributes,
            }],
        },
        primitive: PrimitiveState {
            topology: PrimitiveTopology::TriangleStrip,
            ..Default::default()
        },
        depth_stencil: None,
        multisample: Default::default(),
        multiview: None,
        cache: None,
        fragment: Some(FragmentState {
            module: &shader,
            entry_point: Some("fragment"),
            compilation_options: Default::default(),
            targets: &[Some(ColorTargetState {
                format: config.format,
                blend: Some(BlendState::PREMULTIPLIED_ALPHA_BLENDING),
                write_mask: ColorWrites::ALL,
            })],
        }),
    });
    if let Some(error) = device.pop_error_scope().await {
        return Err(error.to_string().into());
    }
    let failed = Arc::new(AtomicBool::new(false));
    let lost = failed.clone();
    device.set_device_lost_callback(move |_, _| lost.store(true, Ordering::Relaxed));
    let invalid = failed.clone();
    device.on_uncaptured_error(Box::new(move |_| invalid.store(true, Ordering::Relaxed)));
    let sampler = device.create_sampler(&SamplerDescriptor {
        min_filter: FilterMode::Linear,
        mag_filter: FilterMode::Linear,
        ..Default::default()
    });
    let buffer = buffer(&device, STRIDE * 64);
    let mut renderer = Renderer {
        device,
        queue,
        surface,
        config,
        pipeline,
        sampler,
        buffer,
        max,
        failed,
        textures: HashMap::new(),
        layers: vec![],
        instances: vec![],
        batches: vec![],
        bg: Color::BLACK,
        viewport: [0.; 4],
    };
    renderer.allocate(0, 1, 1);
    Ok(renderer)
}
impl Renderer {
    fn allocate(&mut self, id: u32, width: u32, height: u32) {
        let tex = self.device.create_texture(&TextureDescriptor {
            label: None,
            size: Extent3d {
                width,
                height,
                depth_or_array_layers: 1,
            },
            mip_level_count: 1,
            sample_count: 1,
            dimension: TextureDimension::D2,
            format: TextureFormat::Rgba8Unorm,
            usage: TextureUsages::TEXTURE_BINDING
                | TextureUsages::COPY_DST
                | TextureUsages::RENDER_ATTACHMENT,
            view_formats: &[],
        });
        let view = tex.create_view(&Default::default());
        let bind = self.device.create_bind_group(&BindGroupDescriptor {
            label: None,
            layout: &self.pipeline.get_bind_group_layout(0),
            entries: &[
                BindGroupEntry {
                    binding: 0,
                    resource: BindingResource::TextureView(&view),
                },
                BindGroupEntry {
                    binding: 1,
                    resource: BindingResource::Sampler(&self.sampler),
                },
            ],
        });
        self.textures.insert(id, (tex, bind));
    }
    fn upload(&mut self, id: u32, source: ExternalImageSource) -> Result<(), JsValue> {
        let (w, h) = (source.width(), source.height());
        if w == 0 || h == 0 || w > self.max || h > self.max {
            return Err("Unsupported texture size".into());
        }
        if self
            .textures
            .get(&id)
            .is_none_or(|(tex, _)| tex.width() != w || tex.height() != h)
        {
            self.allocate(id, w, h);
        }
        let tex = &self.textures[&id].0;
        self.queue.copy_external_image_to_texture(
            &CopyExternalImageSourceInfo {
                source,
                origin: Origin2d::ZERO,
                flip_y: false,
            },
            CopyExternalImageDestInfo {
                texture: tex,
                mip_level: 0,
                origin: Origin3d::ZERO,
                aspect: TextureAspect::All,
                color_space: PredefinedColorSpace::Srgb,
                premultiplied_alpha: true,
            },
            tex.size(),
        );
        Ok(())
    }
}
#[wasm_bindgen]
impl Renderer {
    pub fn image(&mut self, id: u32, value: HtmlImageElement) -> Result<(), JsValue> {
        self.upload(id, ExternalImageSource::HTMLImageElement(value))
    }
    pub fn video(&mut self, id: u32, value: HtmlVideoElement) -> Result<(), JsValue> {
        self.upload(id, ExternalImageSource::HTMLVideoElement(value))
    }
    pub fn text(&mut self, id: u32, value: HtmlCanvasElement) -> Result<(), JsValue> {
        self.upload(id, ExternalImageSource::HTMLCanvasElement(value))
    }
    pub fn reset(
        &mut self,
        w: u32,
        h: u32,
        bg: u32,
        x: f32,
        y: f32,
        width: f32,
        height: f32,
    ) -> Result<(), JsValue> {
        if w > self.max || h > self.max || w == 0 || h == 0 {
            return Err("Unsupported canvas size".into());
        }
        if self.config.width != w || self.config.height != h {
            self.config.width = w;
            self.config.height = h;
            self.surface.configure(&self.device, &self.config);
        }
        let [r, g, b] = rgb(bg);
        self.bg = Color {
            r: r as f64,
            g: g as f64,
            b: b as f64,
            a: 1.,
        };
        self.viewport = [x, y, width, height];
        self.layers.clear();
        self.textures.retain(|id, _| *id == 0);
        Ok(())
    }
    pub fn layer(
        &mut self,
        texture: u32,
        kind: u32,
        mask: u32,
        color: u32,
        pose: &[f32],
        keys: &[f32],
        points: &[f32],
        chroma: &[f32],
        text_ratio: f32,
    ) -> Result<(), JsValue> {
        if pose.len() != 6 || chroma.len() != 4 || keys.len() % 8 != 0 || (mask == 3 && points.len() != 16) {
            return Err("Invalid layer".into());
        }
        let mut data = [0.; 36];
        data[32..].copy_from_slice(chroma);
        data[8..11].copy_from_slice(&rgb(color));
        data[12] = kind as f32;
        data[13] = mask as f32;
        // Fraction of the cached raster occupied by the text after fillText's maxWidth.
        if text_ratio > 0. {
            let (tex, _) = self.textures.get(&texture).ok_or("Missing text raster")?;
            data[15] = (text_ratio * tex.height() as f32 / tex.width() as f32).min(1.);
        }
        if mask == 3 {
            data[16..32].copy_from_slice(points);
        }
        let mut tracks = Tracks::default();
        set_tracks(&mut tracks, keys)?;
        self.layers.push(Layer {
            texture,
            text_ratio,
            base: pose.try_into().unwrap(),
            tracks,
            data,
        });
        Ok(())
    }
    // Interactive edits touch just one visible layer. Keep its GPU textures
    // and the remainder of the timeline resident during a drag.
    pub fn update_layer(
        &mut self,
        index: usize,
        pose: &[f32],
        keys: &[f32],
        points: &[f32],
        chroma: &[f32],
    ) -> Result<(), JsValue> {
        let l = self.layers.get_mut(index).ok_or("Unknown layer")?;
        if pose.len() != 6 || chroma.len() != 4 || keys.len() % 8 != 0 || (l.data[13] == 3. && points.len() != 16) {
            return Err("Invalid layer geometry".into());
        }
        l.data[32..].copy_from_slice(chroma);
        l.base.copy_from_slice(pose);
        set_tracks(&mut l.tracks, keys)?;
        if l.data[13] == 3. {
            l.data[16..32].copy_from_slice(points);
        }
        Ok(())
    }
    pub fn failed(&self) -> bool {
        self.failed.load(Ordering::Relaxed)
    }
    pub fn render(&mut self, t: f32) -> Result<(), JsValue> {
        if self.failed() {
            return Err("GPU device lost or invalid".into());
        }
        let [ox, oy, vw, vh] = self.viewport;
        self.instances.clear();
        self.batches.clear();
        for l in &self.layers {
            let [x, y, w, h, opacity, angle] = l.at(t);
            if opacity <= 0. || w <= 0. || h <= 0. {
                continue;
            }
            let (s, c) = angle.to_radians().sin_cos();
            let (cx, cy) = (x + w * 0.5 - ox, y + h * 0.5 - oy);
            let (dx, dy) = (
                (w * c.abs() + h * s.abs()) * 0.5,
                (w * s.abs() + h * c.abs()) * 0.5,
            );
            if cx + dx < 0. || cy + dy < 0. || cx - dx > vw || cy - dy > vh {
                continue;
            }
            let mut data = l.data;
            data[..8].copy_from_slice(&[
                cx * 2. / vw - 1.,
                1. - cy * 2. / vh,
                w * c * 2. / vw,
                -w * s * 2. / vh,
                -h * s * 2. / vw,
                -h * c * 2. / vh,
                w,
                h,
            ]);
            data[11] = opacity * 0.01;
            data[14] = t;
            if l.text_ratio > 0. {
                // Match the current box's fillText maxWidth without stretching short strings.
                data[15] /= (l.text_ratio * h / w).min(1.);
            }
            let index = self.instances.len() as u32;
            self.instances.push(data);
            match self.batches.last_mut() {
                Some((id, _, n)) if *id == l.texture => *n += 1,
                _ => self.batches.push((l.texture, index, 1)),
            }
        }
        let bytes = bytemuck::cast_slice(&self.instances);
        if bytes.len() as u64 > self.buffer.size() {
            self.buffer = buffer(&self.device, bytes.len().next_power_of_two() as u64);
        }
        if !bytes.is_empty() {
            self.queue.write_buffer(&self.buffer, 0, bytes);
        }
        let frame = self
            .surface
            .get_current_texture()
            .map_err(|e| e.to_string())?;
        let view = frame.texture.create_view(&Default::default());
        let mut encoder = self.device.create_command_encoder(&Default::default());
        {
            let mut pass = encoder.begin_render_pass(&RenderPassDescriptor {
                color_attachments: &[Some(RenderPassColorAttachment {
                    view: &view,
                    resolve_target: None,
                    ops: Operations {
                        load: LoadOp::Clear(self.bg),
                        store: StoreOp::Store,
                    },
                })],
                ..Default::default()
            });
            pass.set_pipeline(&self.pipeline);
            for &(id, start, count) in &self.batches {
                let (_, group) = self.textures.get(&id).ok_or("Missing texture")?;
                pass.set_bind_group(0, group, &[]);
                pass.set_vertex_buffer(0, self.buffer.slice((start as u64 * STRIDE)..));
                pass.draw(0..4, 0..count);
            }
        }
        self.queue.submit([encoder.finish()]);
        frame.present();
        Ok(())
    }
}
