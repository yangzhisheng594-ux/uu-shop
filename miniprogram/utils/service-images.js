const { cloud } = require('./cloud');
const { serviceImages } = require('./store');
const defaultImages = require('./default-images');

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

// service_images 按 created_at 倒序，取每个服务的最新一条。
function newestByService(rows) {
    const map = {};
    (rows || []).forEach((row) => {
        if (!map[row.service_id]) map[row.service_id] = row;
    });
    return map;
}

async function signedUrlMap(rows) {
    const latest = newestByService(rows);
    const entries = Object.keys(latest).map((key) => ({ id: Number(key), row: latest[key] }));
    const results = await Promise.all(entries.map(async (entry) => {
        try {
            const result = await cloud.storage.createSignedUrl(entry.row.object_path, 3600);
            if (result.error || !result.data) return null;
            return { id: entry.id, url: result.data.signedUrl };
        } catch (error) {
            return null;
        }
    }));
    const urls = {};
    results.forEach((item) => {
        if (item && item.url) urls[item.id] = item.url;
    });
    return urls;
}

// 首次登录时把内置默认图上传到云端存储，之后所有页面都从云端取图。
async function seedDefaultImages(session, services, rows) {
    const latest = newestByService(rows);
    const missing = (services || []).filter((service) => !latest[service.id] && defaultImages[service.code]);
    if (missing.length === 0) return rows;

    const created = [];
    for (const service of missing) {
        const buffer = wx.base64ToArrayBuffer(defaultImages[service.code]);
        const path = cloud.storage.sharedPath(
            session.user.id,
            'services/' + service.code + '/' + Date.now() + '-' + service.id + '.png',
        );
        const uploaded = await cloud.storage.upload(path, buffer, { contentType: 'image/png' });
        if (uploaded.error) continue;
        const saved = await serviceImages.create({
            service_id: service.id,
            object_path: path,
            owner_name: session.user.name || null,
        });
        if (!saved.error && saved.data) created.push(saved.data);
    }
    return created.concat(rows || []);
}

// 未登录时不访问云端存储；页面回落到本地占位图。
async function syncServiceImages(session, services) {
    if (!session) return {};
    const listed = await serviceImages.list();
    if (listed.error) throw listed.error;
    let rows = listed.data || [];
    try {
        rows = await seedDefaultImages(session, services, rows);
    } catch (error) {
        // 默认图同步失败不阻断已有云端图片的展示。
    }
    return signedUrlMap(rows);
}

function chooseImageFile() {
    return new Promise((resolve) => {
        wx.chooseMedia({
            count: 1,
            mediaType: ['image'],
            sourceType: ['album', 'camera'],
            success(result) {
                const file = result.tempFiles && result.tempFiles[0];
                resolve(file || null);
            },
            fail() {
                resolve(null);
            },
        });
    });
}

function readFileBuffer(filePath) {
    return new Promise((resolve) => {
        wx.getFileSystemManager().readFile({
            filePath,
            success(result) {
                resolve(result.data);
            },
            fail() {
                resolve(null);
            },
        });
    });
}

async function uploadFromAlbum(session, service) {
    const file = await chooseImageFile();
    if (!file) return { data: null, error: { message: '未选择图片' } };
    if (file.size && file.size > MAX_UPLOAD_BYTES) {
        return { data: null, error: { message: '图片不能超过 5MB' } };
    }
    const buffer = await readFileBuffer(file.tempFilePath);
    if (!buffer) return { data: null, error: { message: '读取图片失败，请重试' } };

    const lower = String(file.tempFilePath).toLowerCase();
    const isJpeg = lower.indexOf('.jpg') >= 0 || lower.indexOf('.jpeg') >= 0;
    const ext = isJpeg ? 'jpg' : 'png';
    const path = cloud.storage.sharedPath(
        session.user.id,
        'services/' + service.code + '/' + Date.now() + '-' + service.id + '.' + ext,
    );
    try {
        const uploaded = await cloud.storage.upload(path, buffer, {
            contentType: isJpeg ? 'image/jpeg' : 'image/png',
        });
        if (uploaded.error) return { data: null, error: { message: uploaded.error.message } };
        const saved = await serviceImages.create({
            service_id: service.id,
            object_path: path,
            owner_name: session.user.name || null,
        });
        if (saved.error || !saved.data) {
            return { data: null, error: { message: (saved.error && saved.error.message) || '图片记录未保存' } };
        }
        return { data: saved.data, error: null };
    } catch (error) {
        return { data: null, error: { message: error.message || '上传失败，请重试' } };
    }
}

module.exports = { syncServiceImages, uploadFromAlbum };
