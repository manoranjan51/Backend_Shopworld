const test = require("node:test");
const assert = require("node:assert/strict");
const {createSearchProductsHandler} = require("../controller/productcontroller");

const makeResponse = () => ({
    statusCode:200,
    body:null,
    status(code) {
        this.statusCode = code;
        return this;
    },
    json(body) {
        this.body = body;
        return this;
    },
});

const makeProductModel = ({products = [], total = products.length} = {}) => {
    const calls = {};
    return {
        calls,
        find(filter) {
            calls.filter = filter;
            const query = {
                select(fields) {
                    calls.fields = fields;
                    return this;
                },
                sort(value) {
                    calls.sort = value;
                    return this;
                },
                skip(value) {
                    calls.skip = value;
                    return this;
                },
                limit(value) {
                    calls.limit = value;
                    return this;
                },
                lean() {
                    return Promise.resolve(products);
                },
            };
            return query;
        },
        async countDocuments(filter) {
            calls.countFilter = filter;
            return total;
        },
    };
};

test("product search builds safe text, category, price, stock, sort, and pagination queries", async () => {
    const products = [{_id:"product-1", name:"Green chair"}];
    const ProductModel = makeProductModel({products, total:31});
    const handler = createSearchProductsHandler({ProductModel, production:true});
    const response = makeResponse();

    await handler({query:{
        q:"chair.+",
        category:"Home",
        minPrice:"100",
        maxPrice:"900.50",
        inStock:"true",
        sort:"priceLowToHigh",
        page:"2",
        limit:"10",
    }}, response);

    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.body.products, products);
    assert.deepEqual(response.body.pagination, {page:2, limit:10, total:31, totalPages:4});
    assert.equal(ProductModel.calls.filter.$or[0].name.source, "chair\\.\\+");
    assert.equal(ProductModel.calls.filter.categeory, "Home");
    assert.deepEqual(ProductModel.calls.filter.price, {$gte:100, $lte:900.5});
    assert.deepEqual(ProductModel.calls.filter.stock, {$gt:0});
    assert.deepEqual(ProductModel.calls.filter.isTestProduct, {$ne:true});
    assert.deepEqual(ProductModel.calls.sort, {price:1, _id:1});
    assert.equal(ProductModel.calls.skip, 10);
    assert.equal(ProductModel.calls.limit, 10);
    assert.doesNotMatch(ProductModel.calls.fields, /reviews|couponCode/);
});

test("product search returns an empty paginated result when there are no matches", async () => {
    const handler = createSearchProductsHandler({ProductModel:makeProductModel({products:[], total:0})});
    const response = makeResponse();

    await handler({query:{q:"no match"}}, response);

    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.body.products, []);
    assert.equal(response.body.pagination.total, 0);
    assert.equal(response.body.pagination.totalPages, 0);
});

test("product search rejects unsafe or inconsistent filters before querying MongoDB", async () => {
    let queried = false;
    const ProductModel = {
        find() {
            queried = true;
            throw new Error("Invalid search should not query MongoDB.");
        },
    };
    const handler = createSearchProductsHandler({ProductModel});
    const invalidQueries = [
        {minPrice:"500", maxPrice:"100"},
        {page:"0"},
        {limit:"51"},
        {sort:"price:1"},
        {inStock:"yes"},
        {q:["chair"]},
        {unknown:"value"},
    ];

    for (const query of invalidQueries) {
        const response = makeResponse();
        await handler({query}, response);
        assert.equal(response.statusCode, 400, JSON.stringify(query));
    }
    assert.equal(queried, false);
});

test("product search supports descending price, newest, popularity, and out-of-stock filters", async () => {
    const ProductModel = makeProductModel();
    const handler = createSearchProductsHandler({ProductModel});
    for (const [sort, expectedSort] of [
        ["priceHighToLow", {price:-1, _id:-1}],
        ["newest", {createAt:-1, _id:-1}],
        ["popularity", {numReviews:-1, rating:-1, _id:-1}],
    ]) {
        await handler({query:{sort, inStock:"false"}}, makeResponse());
        assert.deepEqual(ProductModel.calls.sort, expectedSort);
        assert.deepEqual(ProductModel.calls.filter.stock, 0);
    }
});
