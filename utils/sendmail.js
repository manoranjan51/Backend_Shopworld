// const nodemailer = require("nodemailer");

// const sendmail = async (to , subject , text, html)=>{
//     if (!process.env.EMAIL_USER || !process.env.EMAIL_PASS) {
//         throw new Error("Email transport is not configured");
//     }

//     const transporter = nodemailer.createTransport({
//         service:'Gmail',
//         auth:{
//             user:process.env.EMAIL_USER,
//             pass:process.env.EMAIL_PASS
//         }
//     });
//     const mailOptions ={
//         from:process.env.EMAIL_USER,
//         to,
//         subject,
//         text,
//         ...(html ? {html} : {})
//     };
//     await transporter.sendMail(mailOptions);
// };

// module.exports = sendmail;



const sendmail = async (to, subject, text, html) => {
    const apiKey = process.env.BREVO_API_KEY;
    const senderEmail = process.env.BREVO_SENDER_EMAIL;

    if (!apiKey || !senderEmail) {
        throw new Error("Brevo email configuration is missing");
    }

    if (!to || !subject || (!text && !html)) {
        throw new Error("Recipient, subject and email content are required");
    }

    const emailData = {
        sender: {
            name: process.env.BREVO_SENDER_NAME || "ShopWorld",
            email: senderEmail
        },
        to: [
            {
                email: to
            }
        ],
        subject
    };

    if (text) {
        emailData.textContent = text;
    }

    if (html) {
        emailData.htmlContent = html;
    }

    const response = await fetch(
        "https://api.brevo.com/v3/smtp/email",
        {
            method: "POST",
            headers: {
                "accept": "application/json",
                "api-key": apiKey,
                "content-type": "application/json"
            },
            body: JSON.stringify(emailData)
        }
    );

    const responseBody = await response.text();

    if (!response.ok) {
        console.error("Brevo email error:", response.status, responseBody);

        throw new Error(
            `Brevo email delivery failed: ${response.status}`
        );
    }

    return responseBody ? JSON.parse(responseBody) : null;
};

module.exports = sendmail;
