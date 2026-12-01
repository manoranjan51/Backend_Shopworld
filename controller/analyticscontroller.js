const Order = require('../model/Ordermodel');
const User = require('../model/Usermodel');
const Product = require('../model/Productmodel');

const getAdminStats = async (req , res)=>{
    try {
        const now = new Date();
        const firstMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 5, 1));
        const [
            totalUsers,
            totalOrders,
            totalProducts,
            testProducts,
            revenueRows,
            monthlyRows,
            orderStatuses,
            topProducts,
            recentOrders,
        ] = await Promise.all([
            User.countDocuments({role:'user'}),
            Order.countDocuments({}),
            Product.countDocuments({isTestProduct:{$ne:true}}),
            Product.countDocuments({isTestProduct:true}),
            Order.aggregate([
                {$group:{
                    _id:null,
                    totalRevenue:{$sum:{$cond:[{$ne:[{$ifNull:['$paymentMode','unknown']},'test']},'$totalAmount',0]}},
                    testRevenue:{$sum:{$cond:[{$eq:['$paymentMode','test']},'$totalAmount',0]}},
                    testOrders:{$sum:{$cond:[{$eq:['$paymentMode','test']},1,0]}},
                }},
            ]),
            Order.aggregate([
                {$match:{createdAt:{$gte:firstMonth},paymentMode:{$ne:'test'}}},
                {$group:{
                    _id:{year:{$year:'$createdAt'},month:{$month:'$createdAt'}},
                    revenue:{$sum:'$totalAmount'},
                    orders:{$sum:1},
                }},
                {$sort:{'_id.year':1,'_id.month':1}},
            ]),
            Order.aggregate([
                {$group:{_id:'$status',count:{$sum:1}}},
                {$sort:{_id:1}},
            ]),
            Order.aggregate([
                {$match:{paymentMode:{$ne:'test'}}},
                {$unwind:'$items'},
                {$lookup:{
                    from:Product.collection.name,
                    localField:'items.productId',
                    foreignField:'_id',
                    as:'product',
                }},
                {$unwind:'$product'},
                {$match:{'product.isTestProduct':{$ne:true}}},
                {$group:{
                    _id:'$items.productId',
                    name:{$first:'$product.name'},
                    category:{$first:'$product.categeory'},
                    quantity:{$sum:'$items.qty'},
                    revenue:{$sum:{$multiply:['$items.price','$items.qty']}},
                }},
                {$sort:{revenue:-1}},
                {$limit:5},
                {$project:{_id:0,name:1,category:1,quantity:1,revenue:1}},
            ]),
            Order.find({}).sort({createdAt:-1}).limit(6).populate('user','name'),
        ]);

        const revenue = revenueRows[0] || {};
        const revenueByMonth = new Map(monthlyRows.map((row) => [
            `${row._id.year}-${row._id.month}`,
            row,
        ]));
        const monthlyRevenue = Array.from({length:6}, (_, index) => {
            const date = new Date(Date.UTC(firstMonth.getUTCFullYear(), firstMonth.getUTCMonth() + index, 1));
            const year = date.getUTCFullYear();
            const month = date.getUTCMonth() + 1;
            const row = revenueByMonth.get(`${year}-${month}`);
            return {
                year,
                month,
                label:date.toLocaleString('en', {month:'short', timeZone:'UTC'}),
                revenue:row?.revenue || 0,
                orders:row?.orders || 0,
            };
        });

        res.json({
            totalUsers,
            totalOrders,
            totalProducts,
            testProducts,
            totalRevenue:revenue.totalRevenue || 0,
            testRevenue:revenue.testRevenue || 0,
            testOrders:revenue.testOrders || 0,
            monthlyRevenue,
            orderStatuses,
            topProducts,
            recentOrders,
        });
    } catch (error) {
        console.error('Error fetching admin analytics:', error.message);
        res.status(500).json({message:'Error fetching stats'});
    }
};

module.exports = {getAdminStats};