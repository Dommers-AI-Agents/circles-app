// Order ahead from a store's menu, pay at pickup (services/orders). Customers.
const express = require('express');
const { protect } = require('../middleware/firebaseAuth');
const orders = require('../controllers/orders/orderController');

const router = express.Router();
router.use(protect);
router.post('/', orders.place);
router.post('/card-check', orders.cardCheck);
router.post('/pay-intent', orders.payIntent);
router.get('/mine', orders.mine);
router.post('/hide-earlier', orders.hideEarlier);
router.get('/:orderId', orders.get);
router.post('/:orderId/cancel', orders.cancel);
router.post('/:orderId/picked-up', orders.pickedUp);
router.post('/:orderId/hide', orders.hide);

module.exports = router;
