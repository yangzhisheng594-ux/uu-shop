const { cloud } = require('./cloud');
const { createTableAccess } = require('./workbuddy-data-access');

const services = createTableAccess(cloud, {
    table: 'services',
    columns: 'id,code,name,summary,duration_min,sort_order,placeholder'.split(','),
    orderBy: { column: 'sort_order', ascending: true },
});

const serviceImages = createTableAccess(cloud, {
    table: 'service_images',
    columns: 'id,service_id,object_path,created_at'.split(','),
    orderBy: { column: 'created_at', ascending: false },
});

const bookings = createTableAccess(cloud, {
    table: 'bookings',
    columns: 'id,service_id,service_name,book_date,time_slot,contact_name,contact_phone,remark,status,created_at'.split(','),
    orderBy: { column: 'created_at', ascending: false },
});

module.exports = { services, serviceImages, bookings };
