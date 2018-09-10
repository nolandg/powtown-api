const axios = require('axios');
const qatch = require('await-to-js').default;

const { settings } = require('../utils.js');

const logonUrl = 'https://powellriver.civicweb.net/Services/SecurityService.svc/security/logon';

//* KsegGOm1#lOvVZKH^9MgldR9@n*bTwvmqE2MCkxTeIdjs4*

const getSessionCookie = async () => {
  const [error, response] = await qatch(axios.post(logonUrl, {
    UserName: settings.iCompass.username,
    Password: settings.iCompass.password,
  }));

  if(error) {
    console.error('Error logging in to iCompass: ', error);
    throw error;
  }

  if(response.data.authenticated) console.log('It worked!!!!!!!!!!!!!!!!!!');
  console.log('Response: ', response);
};

module.exports = {
  iCompassDocs: async (root, args, { user, db }, info) => {
    await getSessionCookie();


    return [{ id: '123', title: 'asdfddd' }];
  },
};
