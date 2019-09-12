const to = require('await-to-js').default;
const shortid = require('shortid');
const { uploadToS3 } = require('./resolvers/files');

const buildFileUploadEndpoint = (settings) => {
  const handleFileUploaded = ({ file }) => new Promise(async (resolve, reject) => {
    const id = shortid.generate();

    const key = `online-form-submissions/uploads/${id}/${file.name}`;
    const [s3Error, s3FileInfo] = await to(uploadToS3(file.data, key, { settings }, { isPublic: false }));
    if (s3Error) {
      console.error('Error uploading to S3: ', s3Error);
      resolve({ status: 500, response: { error: { message: 'Error uploading to S3.' } } });
      return;
    }

    resolve({
      status: 200,
      response: {
        id,
        url: s3FileInfo.Location,
        name: file.name,
        size: file.size,
      },
    });
  });

  return async (req, res, next) => {
    // if (!authorized) {
    //   res.status(401).json({ error: 'Not Authorized' });
    //   return;
    // }

    const file = req.files['files[]'];
    file.meta = req.body;

    const { response, status } = await handleFileUploaded({ file });

    res.status(status).json(response);
  };
};

module.exports = buildFileUploadEndpoint;
