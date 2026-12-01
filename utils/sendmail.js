const nodemailer = require("nodemailer");

const sendmail = async (to , subject , text, html)=>{
    if (!process.env.EMAIL_USER || !process.env.EMAIL_PASS) {
        throw new Error("Email transport is not configured");
    }

    const transporter = nodemailer.createTransport({
        service:'Gmail',
        auth:{
            user:process.env.EMAIL_USER,
            pass:process.env.EMAIL_PASS
        }
    });
    const mailOptions ={
        from:process.env.EMAIL_USER,
        to,
        subject,
        text,
        ...(html ? {html} : {})
    };
    await transporter.sendMail(mailOptions);
};

module.exports = sendmail;