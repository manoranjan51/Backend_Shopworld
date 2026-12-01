const jwt = require('jsonwebtoken');
const User = require('../model/Usermodel');

const formatRestrictionMessage = (baseMessage, reason) => (
    reason ? `${baseMessage} Reason: ${reason}` : baseMessage
);

const protect = async (req , res , next)=>{
    let token;
    if(req.headers.authorization && req.headers.authorization.startsWith('Bearer')){
        try {
            token = req.headers.authorization.split(' ')[1];
            const decoded = jwt.verify(token , process.env.JWT_SECRET);
            req.user = await User.findById(decoded.id).select('-password');
            if (!req.user) {
                return res.status(401).json({message:"Not authorised , user not found"});
            }
            if (req.user.accountStatus === 'suspended') {
                return res.status(403).json({
                    message: formatRestrictionMessage(
                        "Your account has been suspended. Contact support for assistance.",
                        req.user.restrictionReason
                    ),
                    accountStatus: req.user.accountStatus,
                    restrictionReason: req.user.restrictionReason || "",
                });
            }
            return next();
        } catch (error) {
            return res.status(400).json({message:"Not authorised , token failed"});
        }
    }
    return res.status(400).json({message:'Not authorised , no token'});
};

const requirePurchaseAllowed = (req, res, next) => {
    if (!req.user) {
        return res.status(401).json({message:"Not authorised , user not found"});
    }
    if (req.user.accountStatus === 'suspended') {
        return res.status(403).json({
            message: formatRestrictionMessage(
                "Your account has been suspended. Contact support for assistance.",
                req.user.restrictionReason
            ),
            accountStatus: req.user.accountStatus,
            restrictionReason: req.user.restrictionReason || "",
        });
    }
    if (req.user.purchaseRestricted || req.user.accountStatus === 'restricted') {
        return res.status(403).json({
            message: formatRestrictionMessage(
                "Your account is currently restricted from making purchases.",
                req.user.restrictionReason
            ),
            accountStatus: req.user.accountStatus || 'restricted',
            purchaseRestricted: true,
            restrictionReason: req.user.restrictionReason || "",
        });
    }
    return next();
};

module.exports = {protect, requirePurchaseAllowed};